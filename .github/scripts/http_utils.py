"""Shared HTTPS fetching helpers with retries, redirects, and concurrent execution."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import http.client
import ssl
import time
from urllib.parse import quote, urljoin, urlsplit

REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})


def fetch_text(
    url: str,
    *,
    user_agent: str,
    timeout: int = 30,
    max_retries: int = 3,
    max_redirects: int = 5,
    max_bytes: int = 8 * 1024 * 1024,
) -> str:
    """Fetch UTF-8 text over HTTPS with retry and redirect support."""
    last_err: Exception | None = None
    ssl_ctx = ssl.create_default_context()

    for attempt in range(max_retries + 1):
        try:
            current = url
            for _ in range(max_redirects + 1):
                parsed = urlsplit(current)
                if parsed.scheme != "https" or not parsed.hostname:
                    raise ValueError(f"Only HTTPS URLs are supported: {current}")
                target = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
                if parsed.query:
                    target = f"{target}?{parsed.query}"

                conn = http.client.HTTPSConnection(
                    parsed.hostname,
                    parsed.port or 443,
                    timeout=timeout,
                    context=ssl_ctx,
                )
                try:
                    conn.request("GET", target, headers={"User-Agent": user_agent})
                    resp = conn.getresponse()
                    if resp.status in REDIRECT_STATUSES:
                        location = resp.getheader("Location")
                        resp.read()
                        if not location:
                            raise RuntimeError(f"HTTP {resp.status} redirect missing Location: {current}")
                        current = urljoin(current, location)
                        continue
                    if resp.status != 200:
                        resp.read()
                        raise RuntimeError(f"HTTP {resp.status} fetching {current}")
                    data = resp.read(max_bytes + 1)
                    if len(data) > max_bytes:
                        raise RuntimeError(f"Response exceeds {max_bytes} bytes: {current}")
                    return data.decode("utf-8")
                finally:
                    conn.close()
            raise RuntimeError(f"Too many redirects for {url}")
        except (http.client.HTTPException, OSError, TimeoutError, RuntimeError) as exc:
            last_err = exc
            if attempt < max_retries:
                time.sleep(0.5 * (2 ** attempt))

    raise RuntimeError(f"Failed to fetch {url}: {last_err}") from last_err


def fetch_many_text(
    urls: list[str],
    *,
    user_agent: str,
    timeout: int = 30,
    max_retries: int = 3,
    max_redirects: int = 5,
    max_bytes: int = 8 * 1024 * 1024,
) -> list[str]:
    """Fetch multiple HTTPS URLs concurrently while preserving input order."""
    with ThreadPoolExecutor(max_workers=min(len(urls), 4)) as pool:
        futures = [
            pool.submit(
                fetch_text,
                url,
                user_agent=user_agent,
                timeout=timeout,
                max_retries=max_retries,
                max_redirects=max_redirects,
                max_bytes=max_bytes,
            )
            for url in urls
        ]
        return [fut.result() for fut in futures]
