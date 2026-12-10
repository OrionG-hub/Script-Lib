from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
import sys
import unicodedata
from urllib.parse import quote, unquote, urlsplit

TFEL_INDEX = "https://tfel-emby.pages.dev/TFEL-Emby.json"
INVISIBLE_ROOT = "https://raw.githubusercontent.com/xiyuliu509/Player-Icon/refs/heads/master/"
PNG_HEADER = bytes.fromhex("89504e470d0a1a0a")
PNG_END = bytes.fromhex("0000000049454e44ae426082")


def download(url: str) -> bytes:
    return subprocess.run(
        ["curl", "--fail", "--silent", "--show-error", "--location",
         "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
         "--connect-timeout", "15", "--max-time", "45", "--max-filesize",
         "10485760", "--", url],
        check=True, stdout=subprocess.PIPE,
    ).stdout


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


def write_if_changed(path: Path, data: bytes) -> None:
    if not path.is_file() or path.read_bytes() != data:
        path.write_bytes(data)


def mirror(tfel_data: bytes, invisible_data: bytes, destination: Path,
           raw_images_url: str, fetch=download) -> None:
    tfel, tfel_sources = pack_entries(tfel_data, "tfel", "https://tfel-emby.pages.dev/icons/", raw_images_url)
    invisible, invisible_sources = pack_entries(invisible_data, "invisible", INVISIBLE_ROOT + "icon/invisible/", raw_images_url)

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

    paths, urls = zip(*(tfel_sources | invisible_sources).items())
    with ThreadPoolExecutor(max_workers=12) as pool:
        images = dict(zip(paths, pool.map(fetch, urls)))
    for path, image in images.items():
        if not image.startswith(PNG_HEADER) or not image.endswith(PNG_END):
            raise ValueError(f"Invalid PNG: {path}")

    image_dir = destination / "images"
    for folder in ("tfel", "invisible"):
        pack_dir = image_dir / folder
        pack_dir.mkdir(parents=True, exist_ok=True)
        # Remove obsolete paths first so a case-only rename works on macOS too.
        for old in pack_dir.iterdir():
            if old.is_file() and old.suffix.lower() == ".png" and old.relative_to(image_dir) not in images:
                old.unlink()
    for path, image in images.items():
        write_if_changed(image_dir / path, image)
    index = {
        "name": "Sakura Emby 图标",
        "description": "合并 TFEL 图标与五芙临门 · Emby透明图标库（@xiyu）。",
        "icons": tfel + invisible,
    }
    rendered = json.dumps(index, ensure_ascii=False, indent=4) + "\n"
    write_if_changed(destination / "TFEL-Emby.json", rendered.encode())
    print(f"Mirrored {len(images)} PNG files for {len(index['icons'])} icon entries.")


if __name__ == "__main__":
    mirror(download(TFEL_INDEX), download(INVISIBLE_ROOT + "invisible.json"),
           Path(sys.argv[1]), sys.argv[2])
