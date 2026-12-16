# Third-party notices

The project's own code license does not replace the licenses below.

| Component | Version | License / source |
| --- | --- | --- |
| Official WDB CLI | 0.1.2 | MIT — https://github.com/guoxiucai/wdb |
| ws (WDB dependency) | 8.22.1 | MIT — https://github.com/websockets/ws |
| Node.js portable runtime | 24.15.0 | Node.js license and included third-party notices — https://nodejs.org/dist/v24.15.0/ |
| SDL2 | 2.32.10 | zlib — https://github.com/libsdl-org/SDL/tree/release-2.32.10 |
| FFmpeg decoder libraries | 7.0.2 | LGPL-2.1-or-later — https://ffmpeg.org/ |
| Application icon | Owner-supplied Icons8 PNG | Icons8 attribution/terms, not the project's code license — https://icons8.com/license |

The application icon is from [Icons8](https://icons8.com). The original user-supplied artwork is preserved; platform icon containers are generated from it.

This software uses libraries from the FFmpeg project under LGPL v2.1 or later. Client releases use dynamically linked FFmpeg libraries built without GPL or nonfree components. The original FFmpeg and SDL2 source archives, their checksums, and build instructions are provided with the corresponding [GitHub release](https://github.com/robin8yeung/wdb-scrcpy/releases). See `packaging/dependencies.json` and `scripts/build-release-deps.sh` for the exact sources/configuration. No changes are made to the upstream source archives. Users may replace the libraries and rebuild/relink the native client; no restriction on reverse engineering for that purpose is imposed.

Release packages include complete upstream license texts under `licenses/`. Node.js's full LICENSE includes its bundled dependencies. WDB/ws license files are also retained in their npm package directories. Windows-target FFmpeg encoders installed by the official WDB server are a separate installation, not part of this client's decoder libraries.
