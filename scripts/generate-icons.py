"""Export platform containers from the generated master, preserving its alpha."""
from pathlib import Path
import json
from PIL import Image

root = Path(__file__).resolve().parent.parent / "assets" / "icons"
with Image.open(root / "app.png") as source:
    rgba = source.convert("RGBA")
    window_icon = rgba.resize((128, 128), Image.Resampling.LANCZOS)
    (root / "app.rgba").write_bytes(window_icon.tobytes())
    (root / "metadata.json").write_text(json.dumps({"width": 128, "height": 128}) + "\n")
    rgba.save(root / "app.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    rgba.save(root / "app.icns")
print("Created native Windows/macOS icon containers; app.png was preserved.")
