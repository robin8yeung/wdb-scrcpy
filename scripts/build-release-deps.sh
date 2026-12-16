#!/usr/bin/env bash
set -euo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
CACHE="$ROOT/.runtime/release-cache"
ARCH="${WDB_SCRCPY_ARCH:-$(node -p 'process.arch')}"
WORK="$ROOT/.runtime/release-deps/$ARCH"
mkdir -p "$CACHE" "$WORK"
read_pin() { node -e 'const d=require(process.argv[1]); console.log(d[process.argv[2]][process.argv[3]])' "$ROOT/packaging/dependencies.json" "$1" "$2"; }
verify() { local actual; actual=$(shasum -a 256 "$1" | awk '{print $1}'); [ "$actual" = "$2" ] || { echo "Checksum mismatch: $1" >&2; exit 1; }; }
download_source() {
  local file url hash
  file=$(read_pin "$1" file); url=$(read_pin "$1" url); hash=$(read_pin "$1" sha256)
  if [ ! -f "$CACHE/$file" ]; then curl --fail --location --proto '=https' --tlsv1.2 --retry 2 --output "$CACHE/$file.part" "$url"; mv "$CACHE/$file.part" "$CACHE/$file"; fi
  verify "$CACHE/$file" "$hash"
  tar -xf "$CACHE/$file" -C "$WORK"
}
download_source ffmpeg
download_source sdl2
SDL_VERSION=$(read_pin sdl2 version)
FF_VERSION=$(read_pin ffmpeg version)
PREFIX="$WORK/dest/wdb-scrcpy-sdk"
CMAKE="${CMAKE_BINARY:-cmake}"
JOBS="${WDB_SCRCPY_BUILD_JOBS:-4}"
case "$JOBS" in ''|*[!0-9]*) echo 'Invalid build job count' >&2; exit 1;; esac
SDK_ARGS=(-DCMAKE_BUILD_TYPE=Release "-DCMAKE_INSTALL_PREFIX=$PREFIX" -DSDL_SHARED=ON -DSDL_STATIC=OFF -DSDL_TEST=OFF -DSDL_TESTS=OFF -DSDL_FRAMEWORK=OFF)
FF_ARGS=(--prefix=/wdb-scrcpy-sdk --disable-everything --disable-autodetect --disable-programs --disable-doc --enable-shared --disable-static --disable-debug --disable-gpl --disable-nonfree --disable-version3 --disable-avdevice --disable-avfilter --disable-swresample --disable-postproc --enable-avcodec --enable-avformat --enable-avutil --enable-swscale --enable-decoder=h264 --enable-parser=h264 --enable-demuxer=mov,nut --disable-network --disable-x86asm)
case "$(uname -s)" in
  Darwin)
    case "$ARCH" in arm64) TARGET_CPU=arm64;; x64) TARGET_CPU=x86_64;; *) echo 'Unsupported Mac architecture' >&2; exit 1;; esac
    export MACOSX_DEPLOYMENT_TARGET=14.0
    SDK_ARGS+=("-DCMAKE_OSX_ARCHITECTURES=$TARGET_CPU" -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 -DCMAKE_INSTALL_NAME_DIR=@rpath)
    FF_ARGS+=("--arch=$TARGET_CPU" --cc="clang -arch $TARGET_CPU" --install-name-dir=@rpath)
    ;;
  MINGW*|MSYS*) FF_ARGS+=(--target-os=mingw32 --arch=x86_64 --cc=gcc --disable-pthreads --enable-w32threads --extra-ldflags=-static-libgcc);;
  *) echo 'Release builds support macOS and Windows/MSYS2 only' >&2; exit 1;;
esac
"$CMAKE" -S "$WORK/SDL2-$SDL_VERSION" -B "$WORK/sdl-build" "${SDK_ARGS[@]}"
"$CMAKE" --build "$WORK/sdl-build" --config Release --parallel "$JOBS"
"$CMAKE" --install "$WORK/sdl-build" --config Release
cd "$WORK/ffmpeg-$FF_VERSION"
./configure "${FF_ARGS[@]}"
make -j "$JOBS"
make install DESTDIR="$WORK/dest"
# Only development metadata needs the local SDK path. It is not distributed.
python3 - "$PREFIX" <<'PY'
from pathlib import Path
import sys,re
root=Path(sys.argv[1]); prefix=root.as_posix()
for pc in (root/'lib/pkgconfig').glob('*.pc'):
    pc.write_text(re.sub(r'(?m)^(prefix|exec_prefix|libdir|includedir)=/wdb-scrcpy-sdk(?=/|$)', lambda m:m.group(1)+'='+prefix, pc.read_text()))
PY
printf '\nRelease SDK prepared: %s\n' "$PREFIX"
