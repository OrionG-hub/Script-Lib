import argparse
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
from pathlib import Path
import re
import ssl
import sys
import threading
import time
import unicodedata
from urllib.parse import quote, unquote, urljoin, urlsplit

TFEL_INDEX = "https://tfel-emby.pages.dev/TFEL-Emby.json"
TFEL_ICON_PREFIX = "https://tfel-emby.pages.dev/icons/"
INVISIBLE_ROOT = "https://raw.githubusercontent.com/xiyuliu509/Player-Icon/refs/heads/master/"
INVISIBLE_INDEX = INVISIBLE_ROOT + "invisible.json"
INVISIBLE_ICON_PREFIX = INVISIBLE_ROOT + "icon/invisible/"
INDEX_FILENAME = "Sakura-Emby.json"

MAX_WORKERS = 32
MAX_BYTES = 10 * 1024 * 1024
REQUEST_TIMEOUT = 30
MAX_RETRIES = 3
MAX_REDIRECTS = 5
USER_AGENT = "Sakura-EmbyIcon-Sync/1.0"
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})

PNG_HEADER = bytes.fromhex("89504e470d0a1a0a")
PNG_END = bytes.fromhex("0000000049454e44ae426082")


class HttpsFetcher:
    """Thread-safe HTTPS downloader using per-thread keep-alive connections."""

    def __init__(self, timeout: int = REQUEST_TIMEOUT, max_bytes: int = MAX_BYTES) -> None:
        self._timeout = timeout
        self._max_bytes = max_bytes
        self._ssl_ctx = ssl.create_default_context()
        self._local = threading.local()
        self._lock = threading.Lock()
        self._all_conns: list[http.client.HTTPSConnection] = []

    def __enter__(self) -> "HttpsFetcher":
        return self

    def __exit__(self, *args) -> None:
        self.close()

    def close(self) -> None:
        with self._lock:
            conns = list(self._all_conns)
            self._all_conns.clear()
        for conn in conns:
            try:
                conn.close()
            except OSError:
                pass

    def _pool(self) -> dict[tuple[str, int], http.client.HTTPSConnection]:
        pool = getattr(self._local, "conns", None)
        if pool is None:
            pool = {}
            self._local.conns = pool
        return pool

    def _get_conn(self, host: str, port: int) -> http.client.HTTPSConnection:
        pool = self._pool()
        key = (host, port)
        conn = pool.get(key)
        if conn is None:
            conn = http.client.HTTPSConnection(host, port, timeout=self._timeout, context=self._ssl_ctx)
            pool[key] = conn
            with self._lock:
                self._all_conns.append(conn)
        return conn

    def _drop_conn(self, host: str, port: int) -> None:
        conn = self._pool().pop((host, port), None)
        if conn is not None:
            try:
                conn.close()
            except OSError:
                pass

    def _read_body(self, resp: http.client.HTTPResponse, url: str) -> bytes:
        content_length = resp.getheader("Content-Length")
        if content_length is not None:
            try:
                if int(content_length) > self._max_bytes:
                    raise RuntimeError(f"Response exceeds {self._max_bytes} bytes: {url}")
            except ValueError:
                pass

        chunks: list[bytes] = []
        total = 0
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            total += len(chunk)
            if total > self._max_bytes:
                raise RuntimeError(f"Response exceeds {self._max_bytes} bytes: {url}")
            chunks.append(chunk)
        return b"".join(chunks)

    def _request_once(self, url: str, etag: str | None = None) -> tuple[bytes | None, str | None]:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            parsed = urlsplit(current)
            if parsed.scheme != "https" or not parsed.hostname:
                raise ValueError(f"Only HTTPS URLs are supported: {current}")

            host = parsed.hostname
            port = parsed.port or 443
            target = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
            if parsed.query:
                target = f"{target}?{parsed.query}"

            headers = {"User-Agent": USER_AGENT, "Connection": "keep-alive"}
            if etag:
                headers["If-None-Match"] = etag

            conn = self._get_conn(host, port)
            try:
                conn.request("GET", target, headers=headers)
                resp = conn.getresponse()
                status = resp.status
                conn_header = (resp.getheader("Connection") or "").lower()

                if status in REDIRECT_STATUSES:
                    location = resp.getheader("Location")
                    resp.read()
                    if conn_header == "close":
                        self._drop_conn(host, port)
                    if not location:
                        raise RuntimeError(f"HTTP {status} redirect missing Location: {current}")
                    current = urljoin(current, location)
                    continue

                if status == 304:
                    resp.read()
                    resp_etag = resp.getheader("ETag") or etag
                    if conn_header == "close":
                        self._drop_conn(host, port)
                    return None, resp_etag

                if status != 200:
                    resp.read()
                    if conn_header == "close":
                        self._drop_conn(host, port)
                    raise _HttpStatusError(status, current)

                resp_etag = resp.getheader("ETag")
                data = self._read_body(resp, current)
                if conn_header == "close":
                    self._drop_conn(host, port)
                return data, resp_etag
            except _HttpStatusError:
                raise
            except Exception:
                self._drop_conn(host, port)
                raise

        raise RuntimeError(f"Too many redirects for {url}")

    def fetch_conditional(self, url: str, etag: str | None = None) -> tuple[bytes | None, str | None]:
        last_err: Exception | None = None
        for attempt in range(MAX_RETRIES + 1):
            try:
                return self._request_once(url, etag)
            except _HttpStatusError as exc:
                if exc.status != 429 and not (500 <= exc.status < 600):
                    raise RuntimeError(f"HTTP {exc.status} fetching {exc.url}") from exc
                last_err = exc
            except (http.client.HTTPException, OSError, TimeoutError) as exc:
                last_err = exc

            if attempt < MAX_RETRIES:
                time.sleep(0.5 * (2 ** attempt))

        raise RuntimeError(f"Failed to fetch {url} after {MAX_RETRIES + 1} attempts: {last_err}") from last_err

    def fetch(self, url: str) -> bytes:
        data, _ = self.fetch_conditional(url)
        if data is None:
            raise RuntimeError(f"Unexpected 304 Not Modified without ETag for {url}")
        return data


class _HttpStatusError(Exception):
    def __init__(self, status: int, url: str) -> None:
        super().__init__(f"HTTP {status} for {url}")
        self.status = status
        self.url = url


def image_name(url: str, source_prefix: str) -> str:
    if not url.startswith(source_prefix):
        raise ValueError(f"Unexpected icon URL: {url}")
    path = urlsplit(url).path
    filename = unicodedata.normalize("NFC", unquote(path.rsplit("/", 1)[-1]))
    if (path.rsplit("/", 1)[0] != urlsplit(source_prefix).path.rstrip("/")
            or filename.startswith(".") or re.search(r'[<>:"/\\|?*\x00-\x1f]', filename)
            or Path(filename).suffix.lower() != ".png"):
        raise ValueError(f"Invalid icon path: {url}")
    return filename


def pack_entries(data: bytes, folder: str, source_prefix: str, raw_images_url: str):
    index = json.loads(data)
    icons = index.get("icons") if isinstance(index, dict) else None
    if not isinstance(icons, list) or not icons:
        raise ValueError(f"Expected a non-empty icons array for {folder}.")

    sources = {}
    for icon in icons:
        if not isinstance(icon, dict) or not isinstance(icon.get("name"), str):
            raise ValueError("Each icon must have a name.")
        url = icon.get("url")
        if not isinstance(url, str):
            raise ValueError("Each icon must have a URL.")
        filename = image_name(url, source_prefix)
        if sources.setdefault(filename.casefold(), (filename, url)) != (filename, url):
            raise ValueError(f"Conflicting icon filenames in {folder}: {filename}")
        icon["url"] = f"{raw_images_url}/{folder}/{quote(filename, safe='')}"
    return icons, {Path(folder, filename): url for filename, url in sources.values()}


def write_if_changed(path: Path, data: bytes) -> bool:
    if not path.is_file() or path.read_bytes() != data:
        path.write_bytes(data)
        return True
    return False


def _load_etag_cache(path: Path | None) -> dict[str, str]:
    if path is None or not path.is_file():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    return {k: v for k, v in raw.items() if isinstance(k, str) and isinstance(v, str)}


def _save_etag_cache(path: Path, etags: dict[str, str], valid_urls: set[str]) -> None:
    pruned = {url: etag for url, etag in etags.items() if url in valid_urls}
    path.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(pruned, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    write_if_changed(path, rendered.encode("utf-8"))


def mirror(
    tfel_data: bytes,
    invisible_data: bytes,
    destination: Path,
    raw_images_url: str,
    fetch=None,
    *,
    refresh: bool = False,
    etag_cache: Path | None = None,
    workers: int = MAX_WORKERS,
) -> None:
    started = time.monotonic()
    raw_images_url = raw_images_url.rstrip("/")

    tfel, tfel_sources = pack_entries(tfel_data, "tfel", TFEL_ICON_PREFIX, raw_images_url)
    invisible, invisible_sources = pack_entries(invisible_data, "invisible", INVISIBLE_ICON_PREFIX, raw_images_url)

    names = {icon["name"].casefold() for icon in tfel}
    for icon in invisible:
        name = icon["name"]
        if name.casefold() in names:
            name += "（透明）"
            number = 2
            while name.casefold() in names:
                name = f'{icon["name"]}（透明 {number}）'
                number += 1
        icon["name"] = name
        names.add(name.casefold())

    sources = tfel_sources | invisible_sources
    image_dir = destination / "images"
    existing: set[Path] = set()
    removed = 0
    for folder in ("tfel", "invisible"):
        pack_dir = image_dir / folder
        pack_dir.mkdir(parents=True, exist_ok=True)
        # Remove obsolete paths first so a case-only rename works on macOS too.
        for old in pack_dir.iterdir():
            if old.is_file() and old.suffix.lower() == ".png":
                rel = old.relative_to(image_dir)
                if rel not in sources:
                    old.unlink()
                    removed += 1
                else:
                    existing.add(rel)

    if refresh:
        to_fetch = list(sources.items())
        skipped = 0
    else:
        to_fetch = [(path, url) for path, url in sources.items() if path not in existing]
        skipped = len(sources) - len(to_fetch)

    etag_map = _load_etag_cache(etag_cache) if (refresh and fetch is None) else {}
    written = 0

    if to_fetch:
        if fetch is None:
            with HttpsFetcher() as fetcher:
                def sync_one(item: tuple[Path, str]) -> tuple[bool, bool, str, str | None]:
                    path, url = item
                    req_etag = etag_map.get(url) if (refresh and path in existing) else None
                    image, new_etag = fetcher.fetch_conditional(url, req_etag)
                    if image is None:
                        return False, True, url, new_etag
                    if not image.startswith(PNG_HEADER) or not image.endswith(PNG_END):
                        raise ValueError(f"Invalid PNG: {path}")
                    return write_if_changed(image_dir / path, image), False, url, new_etag

                with ThreadPoolExecutor(max_workers=workers) as pool:
                    results = list(pool.map(sync_one, to_fetch))
        else:
            def sync_one(item: tuple[Path, str]) -> tuple[bool, bool, str, str | None]:
                path, url = item
                image = fetch(url)
                if not image.startswith(PNG_HEADER) or not image.endswith(PNG_END):
                    raise ValueError(f"Invalid PNG: {path}")
                return write_if_changed(image_dir / path, image), False, url, None

            with ThreadPoolExecutor(max_workers=workers) as pool:
                results = list(pool.map(sync_one, to_fetch))

        for changed, not_modified, url, new_etag in results:
            if changed:
                written += 1
            if not_modified:
                skipped += 1
            if new_etag is not None:
                etag_map[url] = new_etag

    if etag_cache is not None and fetch is None and (refresh or etag_cache.is_file()):
        _save_etag_cache(etag_cache, etag_map, set(sources.values()))

    index = {
        "name": "Sakura Emby 图标",
        "description": "合并 TFEL 图标与五芙临门 · Emby透明图标库（@xiyu）。",
        "author": "Orion",
        "icons": tfel + invisible,
    }
    rendered = json.dumps(index, ensure_ascii=False, indent=4) + "\n"
    write_if_changed(destination / INDEX_FILENAME, rendered.encode("utf-8"))

    elapsed = time.monotonic() - started
    print(
        f"Mirrored {len(sources)} PNG files for {len(index['icons'])} icon entries "
        f"({written} updated, {skipped} skipped, {removed} removed) in {elapsed:.1f}s."
    )


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Mirror and merge Sakura Emby icons.")
    parser.add_argument("destination", type=Path, help="Output directory for index and images/")
    parser.add_argument("raw_images_url", help="Base raw URL for mirrored images/")
    parser.add_argument("--refresh", action="store_true", help="Re-validate and refresh existing PNGs.")
    parser.add_argument("--etag-cache", type=Path, default=None, help="Optional ETag cache JSON for --refresh.")
    parser.add_argument("--workers", type=int, default=MAX_WORKERS, help="Concurrent download workers.")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args(sys.argv[1:])

    with HttpsFetcher() as fetcher:
        with ThreadPoolExecutor(max_workers=2) as pool:
            tfel_future = pool.submit(fetcher.fetch, TFEL_INDEX)
            invisible_future = pool.submit(fetcher.fetch, INVISIBLE_INDEX)
            tfel_bytes = tfel_future.result()
            invisible_bytes = invisible_future.result()

    mirror(
        tfel_bytes,
        invisible_bytes,
        args.destination,
        args.raw_images_url,
        refresh=args.refresh,
        etag_cache=args.etag_cache,
        workers=args.workers,
    )
