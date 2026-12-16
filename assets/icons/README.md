# Application icon

`app.png` is new generated artwork created for wdb-scrcpy with the built-in image generation tool. It depicts two open blue casement leaves and a bright central opening: a window into a remote Windows desktop. The earlier supplied image was used only as a concept reference and is no longer distributed.

Prompt: Create an original modern application icon of an open architectural casement window, a rounded deep-blue frame, two light-blue glass leaves opening outward, a luminous cyan opening, a strong silhouette at small sizes, and a transparent background. No text, logos, watermark, or extra ornaments. Do not trace or reproduce the reference artwork.

`scripts/generate-icons.py` exports Windows ICO, macOS ICNS, and a 128px RGBA window icon from the master, preserving transparency. The master is kept unchanged; only platform derivatives are resized. These assets are distributed under the project's MIT license.

Master: 1254×1254 RGBA. SHA-256: `9b4eedd1df15b02d14f7982315190618f315c282e14e762d76424aead1f32f9b`.

Full generation prompt (built-in image generation tool, transparent background; supplied image used only as a concept reference):

> Use case: logo-brand. Create a NEW, original application icon for wdb-scrcpy, a remote Windows desktop utility. Input image is a concept reference ONLY: an open architectural casement window. Do not trace, reproduce, or slightly recolor the input design. Design a distinctly new polished modern icon: a solid rounded-square deep midnight-blue outer window frame, two clean light-blue glass casement leaves opened outward in perspective, and a luminous cyan clear opening through the center suggesting remote access into a desktop. Simple bold geometry, strong recognizable silhouette at 32px, restrained blue/cyan palette, subtle premium depth with smooth gradients and crisp edges. Center the whole window symbol with comfortable 12% margins, square 1024x1024 composition. Real transparent background outside the frame. No text, letters, logos, watermark, arrows, computer monitor, extra ornaments, or Microsoft four-pane logo. Deliver one standalone icon, not a grid or presentation board. The result should look visibly different from the supplied reference while retaining only the general metaphor of an opened window.
