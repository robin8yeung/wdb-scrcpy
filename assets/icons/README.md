# Application icon

`app.png` is new generated artwork created for wdb-scrcpy with the built-in image generation tool. It depicts two open blue casement leaves and a bright central opening: a window into a remote Windows desktop. The earlier supplied image was used only as a concept reference and is no longer distributed.

Prompt: Create an original modern application icon of an open architectural casement window, a rounded deep-blue frame, two light-blue glass leaves opening outward, a luminous cyan opening, a strong silhouette at small sizes, and a transparent background. No text, logos, watermark, or extra ornaments. Do not trace or reproduce the reference artwork.

`scripts/generate-icons.py` exports Windows ICO, macOS ICNS, and a 128px RGBA window icon from the master, preserving transparency. The master is kept unchanged; only platform derivatives are resized. These assets are distributed under the project's MIT license.
