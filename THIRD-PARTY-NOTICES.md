# Third-party notices

The project's own code license does not replace the licenses below.

| Component | Version | License / source |
| --- | --- | --- |
| wdb fork CLI | 0.1.2, commit `8deb755` | MIT — https://github.com/robin8yeung/wdb (fork of https://github.com/guoxiucai/wdb) |
| ws (WDB dependency) | 8.22.1 | MIT — https://github.com/websockets/ws |
| Node.js portable runtime | 24.15.0 | Node.js license and included third-party notices — https://nodejs.org/dist/v24.15.0/ |
| SDL2 | 2.32.10 | zlib — https://github.com/libsdl-org/SDL/tree/release-2.32.10 |
| FFmpeg decoder libraries | 7.0.2 | LGPL-2.1-or-later — https://ffmpeg.org/ |
| Intel VPL dispatcher | 2.17.0 | MIT — https://github.com/intel/libvpl |
| FFmpeg desktop capture/encoder | 9.0.3, D3D11 compatibility patch | LGPL-2.1-or-later — https://ffmpeg.org/ |

Windows runtime DLL closures may include MinGW-w64 winpthreads (MIT and BSD-3-Clause). Its complete upstream COPYING is included beside `libwinpthread-1.dll` as `winpthreads-LICENSE.txt`; the DLL and notice come from the same MSYS2 UCRT64 toolchain installation.

This software uses libraries from the FFmpeg project under LGPL v2.1 or later. Client releases use dynamically linked FFmpeg libraries built without GPL or nonfree components. The original FFmpeg and SDL2 source archives, their checksums, and build instructions are provided with the corresponding [GitHub release](https://github.com/robin8yeung/wdb-scrcpy/releases). See `packaging/dependencies.json` and `scripts/build-release-deps.sh` for the exact sources/configuration. Original upstream archives are retained unchanged; the server build applies the separately distributed patches under `packaging/patches/` (D3D11 compatibility, desktop capture cache and VPL CRT compatibility). Users may replace the libraries and rebuild/relink the native client; no restriction on reverse engineering for that purpose is imposed.

Release packages include complete upstream license texts under `licenses/`. Node.js's full LICENSE includes its bundled dependencies. WDB/ws license files are also retained in their npm package directories. The bundled Windows server contains a separate LGPL FFmpeg build with Desktop Duplication, Direct3D11 / VPL scaling and Quick Sync / Media Foundation; it does not use an encoder installed by WDB. Its original source archives, compatibility patches and build script (`scripts/build-server-deps.sh`) accompany each release.
