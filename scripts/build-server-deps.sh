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
tar -xf "$CACHE/$FILE" -C "$WORK"
cd "$WORK/ffmpeg-$(read_pin version)"
# Legacy Intel drivers reject VIDEO_ENCODER texture binding on video-processor
# output; Media Foundation receives CPU NV12 frames, so only render binding is needed.
patch --forward -p1 < "$ROOT/packaging/patches/ffmpeg-d3d11-scale.patch"
./configure --prefix=/wdb-scrcpy-server-sdk --target-os=mingw32 --arch=x86_64 --cc=gcc \
  --disable-everything --disable-autodetect --disable-doc --disable-debug \
  --disable-gpl --disable-nonfree --disable-version3 --enable-shared --disable-static \
  --disable-pthreads --enable-w32threads --disable-x86asm --disable-network \
  --disable-ffplay --disable-ffprobe --enable-ffmpeg --enable-mediafoundation --enable-d3d11va \
  --enable-avcodec --enable-avformat --enable-avutil --enable-avdevice --enable-avfilter \
  --enable-swscale --enable-swresample \
  --enable-indev=lavfi --enable-filter=ddagrab,scale_d3d11,hwdownload,format,scale,testsrc2 \
  --enable-encoder=h264_mf,wrapped_avframe,rawvideo --enable-decoder=wrapped_avframe,rawvideo \
  --enable-muxer=mp4,null --enable-protocol=pipe,file --extra-ldflags=-static-libgcc
make -j "${WDB_SCRCPY_BUILD_JOBS:-4}"
make install DESTDIR="$WORK/dest"
printf '\nServer SDK prepared\n'
