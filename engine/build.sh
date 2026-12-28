#!/usr/bin/env bash
# Builds the small FFmpeg the app ships, from the official, checksum-pinned sources.
#   engine/build.sh mac-arm64 | mac-x64 | win-x64      (win-x64 is cross-compiled on Linux)
# Needs: cmake, nasm, pkg-config and a C/C++ compiler (mingw-w64 for Windows).
set -euo pipefail
TARGET=$1
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${WORK:-"$HERE/work/$TARGET"}
OUT="$HERE/bin/$TARGET"
JOBS=$(getconf _NPROCESSORS_ONLN)
source "$HERE/configure-flags.sh"

FFMPEG=9.1 FFMPEG_SHA=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
X265=4.2 X265_SHA=40b1ea0453e0309f0eba934e0ddf533f8f6295966679e8894e8f1c1c8d5e1210
NV_TAG=n13.0.19.0

mkdir -p "$WORK/prefix" "$OUT"; cd "$WORK"
fetch() { # url file sha256
  [ -f "$2" ] || curl -fsSL --retry 4 -o "$2" "$1"
  echo "$3  $2" | shasum -a 256 -c -
}
fetch "https://ffmpeg.org/releases/ffmpeg-$FFMPEG.tar.xz" ffmpeg.tar.xz "$FFMPEG_SHA"
fetch "https://bitbucket.org/multicoreware/x265_git/downloads/x265_$X265.tar.gz" x265.tar.gz "$X265_SHA"
tar xf ffmpeg.tar.xz; tar xf x265.tar.gz

CM=(); FF=()
case $TARGET in
  mac-*)
    ARCH=arm64; [ "$TARGET" = mac-x64 ] && ARCH=x86_64
    export MACOSX_DEPLOYMENT_TARGET=13.0
    CM=(-DCMAKE_OSX_ARCHITECTURES=$ARCH -DCMAKE_OSX_DEPLOYMENT_TARGET=13.0 -DCMAKE_SYSTEM_NAME=Darwin -DCMAKE_SYSTEM_PROCESSOR=$ARCH)
    FF=(--arch=$ARCH --enable-cross-compile --target-os=darwin --cc="clang -arch $ARCH" --cxx="clang++ -arch $ARCH"
        --enable-videotoolbox --enable-encoder=hevc_videotoolbox --extra-libs=-lc++)
    ;;
  win-x64)
    H=x86_64-w64-mingw32
    CM=(-DCMAKE_SYSTEM_NAME=Windows -DCMAKE_SYSTEM_PROCESSOR=x86_64 -DCMAKE_C_COMPILER=$H-gcc-posix -DCMAKE_CXX_COMPILER=$H-g++-posix -DCMAKE_RC_COMPILER=$H-windres)
    [ -d nv ] || git clone -q --depth 1 -b $NV_TAG https://github.com/FFmpeg/nv-codec-headers nv
    make -C nv PREFIX="$WORK/prefix" install >/dev/null
    FF=(--arch=x86_64 --target-os=mingw32 --enable-cross-compile --cross-prefix=$H- --cc=$H-gcc-posix --cxx=$H-g++-posix
        --enable-ffnvcodec --enable-nvenc --enable-encoder=hevc_nvenc --extra-ldflags=-static --extra-libs="-lstdc++ -lwinpthread")
    ;;
  *) echo "unknown target $TARGET"; exit 1 ;;
esac

# 10-bit only: that is the one format the dome takes.
cmake -S "x265_$X265/source" -B x265-build -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$WORK/prefix" -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DHIGH_BIT_DEPTH=ON -DENABLE_SHARED=OFF -DENABLE_CLI=OFF "${CM[@]}" >/dev/null
cmake --build x265-build -j "$JOBS" >/dev/null
cmake --install x265-build >/dev/null
# x265 also asks for the shared GCC library, a file ordinary Windows computers do not have.
sed -i.bak 's/-lgcc_s//g' prefix/lib/pkgconfig/x265.pc

cd "ffmpeg-$FFMPEG"
export PKG_CONFIG_LIBDIR="$WORK/prefix/lib/pkgconfig"
./configure --prefix="$WORK/prefix" "${ENGINE_FLAGS[@]}" "${FF[@]}" --pkg-config=pkg-config --pkg-config-flags=--static \
  --extra-cflags="-I$WORK/prefix/include" || { tail -40 ffbuild/config.log; exit 1; }
EXE=; [ "$TARGET" = win-x64 ] && EXE=.exe
make -j "$JOBS" "ffmpeg$EXE" "ffprobe$EXE" >/dev/null
cp "ffmpeg$EXE" "ffprobe$EXE" "$OUT/"
[ "${TARGET#mac}" = "$TARGET" ] || codesign --force --sign - "$OUT/ffmpeg" "$OUT/ffprobe"
if [ "$TARGET" = win-x64 ]; then
  # Only files that every Windows computer has. Anything else would stop the app from working for artists.
  for f in "$OUT"/*.exe; do
    EXTRA=$($H-objdump -p "$f" | awk '/DLL Name:/{print tolower($3)}' | grep -vxE '(kernel32|user32|advapi32|shell32|ole32|oleaut32|bcrypt|msvcrt|ws2_32|gdi32|psapi|shlwapi)\.dll|api-ms-win-crt-[a-z0-9-]+\.dll' || true)
    [ -z "$EXTRA" ] || { echo "$f needs files that Windows does not have:"; echo "$EXTRA"; exit 1; }
  done
fi
ls -l "$OUT"
