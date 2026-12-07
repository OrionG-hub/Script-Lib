import json
from pathlib import Path
import sys


def update_index(data: bytes, destination: Path) -> bool:
    index = json.loads(data)
    icons = index.get("icons") if isinstance(index, dict) else None
    if not isinstance(icons, list) or not icons:
        raise ValueError("Expected a non-empty icons array.")

    for icon in icons:
        if not isinstance(icon, dict) or not isinstance(icon.get("name"), str):
            raise ValueError("Each icon must have a name.")
        url = icon.get("url")
        if not isinstance(url, str) or not url.startswith(("https://", "http://")):
            raise ValueError("Each icon must have an HTTP(S) URL.")

    if destination.exists() and destination.read_bytes() == data:
        return False

    destination.write_bytes(data)
    return True


if __name__ == "__main__":
    changed = update_index(Path(sys.argv[1]).read_bytes(), Path(sys.argv[2]))
    print("Icon index updated." if changed else "Icon index unchanged.")
