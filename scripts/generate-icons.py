"""Package the supplied PNG without changing the source artwork."""
from pathlib import Path
import json
from PIL import Image

root = Path(__file__).resolve().parent.parent / "assets" / "icons"
with Image.open(root / "app.png") as source:
    rgba = source.convert("RGBA")
    (root / "app.rgba").write_bytes(rgba.tobytes())
    (root / "metadata.json").write_text(json.dumps({"width": rgba.width, "height": rgba.height}) + "\n")
    rgba.save(root / "app.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (80, 80)])
    rgba.save(root / "app.icns")
print("Created native Windows/macOS icon containers; app.png was preserved.")
