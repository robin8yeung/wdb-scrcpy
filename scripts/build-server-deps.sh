#!/usr/bin/env bash
set -euo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
CACHE="$ROOT/.runtime/release-cache"
WORK="$ROOT/.runtime/server-deps"
mkdir -p "$CACHE" "$WORK"
read_pin() { node -e 'console.log(require(process.argv[1]).serverFfmpeg[process.argv[2]])' "$ROOT/packaging/dependencies.json" "$1"; }
FILE=$(read_pin file)
if [ ! -f "$CACHE/$FILE" ]; then
  curl --fail --location --proto '=https' --tlsv1.2 --retry 2 --output "$CACHE/$FILE.part" "$(read_pin url)"
  mv "$CACHE/$FILE.part" "$CACHE/$FILE"
fi
ACTUAL=$(sha256sum "$CACHE/$FILE" | awk '{print $1}')
[ "$ACTUAL" = "$(read_pin sha256)" ] || { echo 'Server FFmpeg source checksum mismatch' >&2; exit 1; }
VPL_FILE=$(node -p 'require("./packaging/dependencies.json").libvpl.file')
VPL_URL=$(node -p 'require("./packaging/dependencies.json").libvpl.url')
VPL_HASH=$(node -p 'require("./packaging/dependencies.json").libvpl.sha256')
if [ ! -f "$CACHE/$VPL_FILE" ]; then curl --fail --location --proto '=https' --tlsv1.2 --retry 2 --output "$CACHE/$VPL_FILE" "$VPL_URL"; fi
[ "$(sha256sum "$CACHE/$VPL_FILE" | awk '{print $1}')" = "$VPL_HASH" ] || { echo 'Intel VPL source checksum mismatch' >&2; exit 1; }
tar -xf "$CACHE/$VPL_FILE" -C "$WORK"
VPL_SOURCE="$WORK/libvpl-$(node -p 'require("./packaging/dependencies.json").libvpl.version')"
(cd "$VPL_SOURCE" && patch --forward -p1 < "$ROOT/packaging/patches/libvpl-mingw-crt.patch")
VPL_PREFIX="$WORK/dest/wdb-scrcpy-server-sdk"
cmake -S "$WORK/libvpl-$(node -p 'require("./packaging/dependencies.json").libvpl.version')" -B "$WORK/vpl-build" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release "-DCMAKE_INSTALL_PREFIX=$(cygpath -m "$VPL_PREFIX")" \
  -DBUILD_SHARED_LIBS=ON -DBUILD_TESTS=OFF -DBUILD_EXAMPLES=OFF -DINSTALL_EXAMPLES=OFF \
  -DINSTALL_LIB=ON -DINSTALL_DEV=ON -DCMAKE_SHARED_LINKER_FLAGS="-static-libgcc -static-libstdc++"
cmake --build "$WORK/vpl-build" --parallel "${WDB_SCRCPY_BUILD_JOBS:-4}"
cmake --install "$WORK/vpl-build"
export PKG_CONFIG_PATH="$VPL_PREFIX/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
tar -xf "$CACHE/$FILE" -C "$WORK"
cd "$WORK/ffmpeg-$(read_pin version)"
# Legacy Intel drivers reject VIDEO_ENCODER texture binding on video-processor
# output; Media Foundation receives CPU NV12 frames, so only render binding is needed.
patch --forward -p1 < "$ROOT/packaging/patches/ffmpeg-d3d11-scale.patch"
patch --forward -p1 < "$ROOT/packaging/patches/ffmpeg-ddagrab-single-copy.patch"
# QSV render targets require individual textures on older Intel drivers.
patch --forward -p1 < "$ROOT/packaging/patches/ffmpeg-d3d11-render-target-pool.patch"
./configure --prefix=/wdb-scrcpy-server-sdk --target-os=mingw32 --arch=x86_64 --cc=gcc \
  --disable-everything --disable-autodetect --disable-doc --disable-debug \
  --disable-gpl --disable-nonfree --disable-version3 --enable-shared --disable-static \
  --disable-pthreads --enable-w32threads --disable-x86asm --disable-network \
  --disable-ffplay --disable-ffprobe --enable-ffmpeg --enable-mediafoundation --enable-d3d11va --enable-libvpl \
  --enable-avcodec --enable-avformat --enable-avutil --enable-avdevice --enable-avfilter \
  --enable-swscale --enable-swresample \
  --enable-indev=lavfi --enable-filter=ddagrab,vpp_qsv,scale_d3d11,hwdownload,hwmap,format,scale,testsrc2 \
  --enable-encoder=h264_mf,h264_qsv,wrapped_avframe,rawvideo --enable-decoder=wrapped_avframe,rawvideo \
  --enable-muxer=mp4,nut,null --enable-protocol=pipe,file --extra-ldflags=-static-libgcc
make -j "${WDB_SCRCPY_BUILD_JOBS:-4}"
make install DESTDIR="$WORK/dest"
printf '\nServer SDK prepared\n'
