#!/usr/bin/env bash
set -euo pipefail
VERSION="${WDB_SCRCPY_VERSION:-0.1.2}"
VERSION="${VERSION#v}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$ ]] || { echo 'Invalid release version' >&2; exit 1; }
[[ "$(uname -s)" = Darwin ]] || { echo 'This installer supports macOS. On Windows use install.ps1.' >&2; exit 1; }
ARCH=$(uname -m)
if [[ "$(sysctl -in hw.optional.arm64 2>/dev/null || true)" = 1 ]]; then ARCH=arm64; fi
case "$ARCH" in arm64) ;; x86_64) ARCH=x64;; *) echo "Unsupported CPU: $ARCH" >&2; exit 1;; esac
BASE="${WDB_SCRCPY_RELEASE_BASE_URL:-https://github.com/robin8yeung/wdb-scrcpy/releases/download/v$VERSION}"
INSTALL_ROOT="${WDB_SCRCPY_HOME:-$HOME/.local/share/wdb-scrcpy}"
BIN_DIR="${WDB_SCRCPY_BIN_DIR:-$HOME/.local/bin}"
for directory in "$INSTALL_ROOT" "$BIN_DIR"; do
  [[ "$directory" = /* && "$directory" != / && "$directory" != *$'\n'* ]] || { echo 'Installation directories must be absolute paths' >&2; exit 1; }
  [[ ! -L "$directory" ]] || { echo "Refusing symlink installation directory: $directory" >&2; exit 1; }
done
TOP="wdb-scrcpy-$VERSION-darwin-$ARCH"
ASSET="$TOP.tar.gz"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/wdb-scrcpy.XXXXXXXX")
trap 'rm -rf -- "$WORK"' EXIT
get_asset() {
  if [[ -n "${WDB_SCRCPY_ASSET_DIR:-}" ]]; then
    cp -- "$WDB_SCRCPY_ASSET_DIR/$1" "$2"
  else
    [[ "$BASE" = https://* ]] || { echo 'Release downloads require HTTPS' >&2; exit 1; }
    local status curl_status=0
    status=$(curl --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 --connect-timeout 15 --max-time 300 --retry 2 --output "$2" --write-out '%{http_code}' "$BASE/$1") || curl_status=$?
    if [[ "$status" = 404 ]]; then
      echo "Cannot install v$VERSION: release asset $1 was not found (HTTP 404)." >&2
      echo 'The release may not be published yet, or its assets are incomplete. Check https://github.com/robin8yeung/wdb-scrcpy/releases' >&2
      echo 'Existing installation was preserved.' >&2
      return 1
    fi
    if [[ "$curl_status" != 0 || "$status" != 2[0-9][0-9] ]]; then
      echo "Could not download $1 (curl $curl_status, HTTP $status). Existing installation was preserved." >&2
      return 1
    fi
  fi
}
get_asset SHA256SUMS.txt "$WORK/SHA256SUMS.txt"
EXPECTED=$(awk -v name="$ASSET" '$2==name {print $1}' "$WORK/SHA256SUMS.txt")
[[ "$EXPECTED" =~ ^[a-fA-F0-9]{64}$ ]] || { echo "No unique SHA-256 entry for $ASSET" >&2; exit 1; }
get_asset "$ASSET" "$WORK/$ASSET"
ACTUAL=$(shasum -a 256 "$WORK/$ASSET" | awk '{print $1}')
[[ "$ACTUAL" = "$EXPECTED" ]] || { echo 'Archive checksum mismatch; existing installation was preserved' >&2; exit 1; }
tar -tzf "$WORK/$ASSET" > "$WORK/entries"
while IFS= read -r entry; do
  [[ "$entry" = "$TOP/"* && "/$entry/" != */../* && "/$entry/" != */./* ]] || { echo 'Unsafe archive path' >&2; exit 1; }
done < "$WORK/entries"
if tar -tvzf "$WORK/$ASSET" | awk 'substr($0,1,1)=="l" || substr($0,1,1)=="h" {found=1} END {exit !found}'; then echo 'Archive links are not allowed' >&2; exit 1; fi
mkdir "$WORK/unpack"
tar -xzf "$WORK/$ASSET" -C "$WORK/unpack"
PAYLOAD="$WORK/unpack/$TOP"
[[ -x "$PAYLOAD/runtime/node" && -f "$PAYLOAD/bin/wdb-scrcpy.js" ]] || { echo 'Incomplete release package' >&2; exit 1; }
[[ "$("$PAYLOAD/runtime/node" "$PAYLOAD/bin/wdb-scrcpy.js" --version)" = "$VERSION" ]] || { echo 'Release version mismatch' >&2; exit 1; }
"$PAYLOAD/runtime/node" "$PAYLOAD/bin/self-check.js"
for directory in "$INSTALL_ROOT/versions" "$INSTALL_ROOT/bin"; do [[ ! -L "$directory" ]] || { echo 'Refusing symlink version/bin directory' >&2; exit 1; }; done
if [[ -e "$BIN_DIR/wdb-scrcpy" ]] && ! grep -Fq '# managed by wdb-scrcpy' "$BIN_DIR/wdb-scrcpy"; then echo 'Existing command is not managed by this installer' >&2; exit 1; fi
mkdir -p "$INSTALL_ROOT/versions" "$INSTALL_ROOT/bin" "$BIN_DIR"
DEST="$INSTALL_ROOT/versions/$VERSION"
if [[ -e "$DEST" ]]; then
  [[ -f "$DEST/.archive-sha256" && "$(cat "$DEST/.archive-sha256")" = "$EXPECTED" ]] || { echo 'Existing version differs; refusing to overwrite it' >&2; exit 1; }
else
  printf '%s\n' "$EXPECTED" > "$PAYLOAD/.archive-sha256"
  mv -- "$PAYLOAD" "$DEST"
fi
printf '%s\n' "$BIN_DIR" > "$INSTALL_ROOT/.command-dir.tmp"
mv -- "$INSTALL_ROOT/.command-dir.tmp" "$INSTALL_ROOT/.command-dir"
printf '%s\n' "$VERSION" > "$INSTALL_ROOT/current.tmp"
mv -- "$INSTALL_ROOT/current.tmp" "$INSTALL_ROOT/current"
cat > "$INSTALL_ROOT/bin/wdb-scrcpy.tmp" <<'LAUNCHER'
#!/bin/sh
set -eu
base=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
version=$(cat "$base/current")
case "$version" in ''|*[!0-9A-Za-z.-]*) echo 'Invalid installed version' >&2; exit 1;; esac
exec "$base/versions/$version/runtime/node" "$base/versions/$version/bin/wdb-scrcpy.js" "$@"
LAUNCHER
chmod 755 "$INSTALL_ROOT/bin/wdb-scrcpy.tmp"
mv -- "$INSTALL_ROOT/bin/wdb-scrcpy.tmp" "$INSTALL_ROOT/bin/wdb-scrcpy"
# Use a tiny relocatable launcher rather than replacing an existing WDB command.
printf '#!/bin/sh\n# managed by wdb-scrcpy\nexec %q "$@"\n' "$INSTALL_ROOT/bin/wdb-scrcpy" > "$BIN_DIR/wdb-scrcpy.tmp"
chmod 755 "$BIN_DIR/wdb-scrcpy.tmp"
mv -- "$BIN_DIR/wdb-scrcpy.tmp" "$BIN_DIR/wdb-scrcpy"
# Provide the pinned wdb command only when the user has no WDB entry.
# Connection management stays in the unmodified public wdb executable.
if [[ ! -e "$BIN_DIR/wdb" && ! -L "$BIN_DIR/wdb" ]] && ! command -v wdb >/dev/null 2>&1; then
  if [[ -e "$INSTALL_ROOT/bin/wdb" || -L "$INSTALL_ROOT/bin/wdb" ]] && ! grep -Fq '# managed by wdb-scrcpy' "$INSTALL_ROOT/bin/wdb"; then
    echo 'Existing private WDB command is not managed by this installer' >&2; exit 1
  fi
  cat > "$INSTALL_ROOT/bin/wdb.tmp" <<'WDB_LAUNCHER'
#!/bin/sh
# managed by wdb-scrcpy (wdb launcher)
set -eu
base=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
version=$(cat "$base/current")
case "$version" in ''|*[!0-9A-Za-z.-]*) echo 'Invalid installed version' >&2; exit 1;; esac
entry="$base/versions/$version/node_modules/windows-debug-bridge/bin/wdb.js"
# Compatibility with the immutable 0.1.0 release payload.
[ -f "$entry" ] || entry="$base/versions/$version/node_modules/@tsingwill/wdb/bin/wdb.js"
exec "$base/versions/$version/runtime/node" "$entry" "$@"
WDB_LAUNCHER
  chmod 755 "$INSTALL_ROOT/bin/wdb.tmp"
  mv -- "$INSTALL_ROOT/bin/wdb.tmp" "$INSTALL_ROOT/bin/wdb"
  if [[ "$BIN_DIR" != "$INSTALL_ROOT/bin" ]]; then
    printf '#!/bin/sh\n# managed by wdb-scrcpy (wdb launcher)\nexec %q "$@"\n' "$INSTALL_ROOT/bin/wdb" > "$BIN_DIR/wdb.tmp"
    chmod 755 "$BIN_DIR/wdb.tmp"
    mv -- "$BIN_DIR/wdb.tmp" "$BIN_DIR/wdb"
  fi
fi
if [[ "${WDB_SCRCPY_MODIFY_PATH:-1}" = 1 ]]; then
  PROFILE="${WDB_SCRCPY_PROFILE:-}"
  if [[ -z "$PROFILE" ]]; then
    case "${SHELL:-/bin/zsh}" in *zsh) PROFILE="$HOME/.zshrc";; *bash) PROFILE="$HOME/.bash_profile";; *) PROFILE="$HOME/.profile";; esac
  fi
  LINE=$(printf 'export PATH=%q:$PATH' "$BIN_DIR")
  if [[ ! -f "$PROFILE" ]] || ! grep -Fqx -- "$LINE" "$PROFILE"; then
    mkdir -p "$(dirname -- "$PROFILE")"
    printf '\n# wdb-scrcpy command\n%s\n' "$LINE" >> "$PROFILE"
  fi
fi
printf '\nInstalled wdb-scrcpy %s (%s).\nCommand: %s\nOpen a new terminal, then run: wdb-scrcpy\n' "$VERSION" "$ARCH" "$BIN_DIR/wdb-scrcpy"
