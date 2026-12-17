"""Builds the website into site.zip, pointing it at the deployed service.
Usage: python scripts/build-site.py wss://..."""
import json, pathlib, sys, zipfile

root = pathlib.Path(__file__).resolve().parent.parent
files = {p.name: p.read_bytes() for p in (root / "web").iterdir() if p.is_file()}
files["config.js"] = f"window.SOCKET_URL = {json.dumps(sys.argv[1])};\n".encode()
for name in ("road.mjs", "detect.mjs", "yamuna-expressway.json"):
    files[f"shared/{name}"] = (root / "src" / name).read_bytes()
with zipfile.ZipFile(root / "site.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for name, data in sorted(files.items()):
        z.writestr(name, data)
print(f"site.zip: {len(files)} files")
