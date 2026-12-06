#!/usr/bin/env bash
# Release build for Linux, run on Linux (x64 or arm64; it builds for the
# machine's own architecture):
#
#   scripts/build/build-linux.sh [--e2e] [--skip-checks]
#
# Checks the tools, installs exactly what package-lock.json names (npm ci),
# runs the type check and the unit tests, builds the AppImage, .deb and .rpm
# (the targets electron-builder.yml names) and prints where they are, with
# sizes and SHA-256:
#   x64    docconversion-<version>.AppImage, docconversion_<version>_amd64.deb,
#          docconversion-<version>.x86_64.rpm
#   arm64  docconversion-<version>-arm64.AppImage, docconversion_<version>_arm64.deb,
#          docconversion-<version>.aarch64.rpm
# The .rpm needs rpmbuild (apt install rpm); without it the .rpm is skipped,
# with a note.
#
#   --e2e          also run the command-line and window checks against the
#                  build (npm run test:cli, npm run test:ui). test:ui drives
#                  the real window and overwrites the clipboard; it runs under
#                  xvfb-run when that is installed.
#   --skip-checks  skip the type check and unit tests (not for a release).
set -euo pipefail

e2e=0
checks=1
for arg in "$@"; do
  case "$arg" in
    --e2e) e2e=1 ;;
    --skip-checks) checks=0 ;;
    -h | --help)
      sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "unknown option: $arg (try --help)" >&2
      exit 2
      ;;
  esac
done

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

step() { printf '\n==> %s\n' "$*"; }
fail() {
  printf 'build-linux: %s\n' "$*" >&2
  exit 1
}

step "Checking prerequisites"
[ "$(uname -s)" = "Linux" ] || fail "this script builds the Linux release and runs on Linux; use build-macos.sh or build-windows.ps1 elsewhere"
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) fail "the Linux build is x64 or arm64; this machine is $(uname -m)" ;;
esac
command -v node >/dev/null || fail "Node.js is not installed (see package.json engines)"
command -v npm >/dev/null || fail "npm is not installed"
node scripts/build/check-node.mjs || exit 1
echo "npm $(npm --version)"
[ -f resources/ocr/eng.traineddata.gz ] || fail "resources/ocr/eng.traineddata.gz is missing: run node scripts/fetch-ocr-assets.mjs"
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  echo "note: the working tree has uncommitted changes; they go into this build"
fi
version="$(node -p "require('./package.json').version")"
echo "Building Document Converter $version for Linux $arch"

# Targets and names: electron-builder.yml's, plus -arm64 on an arm64 AppImage
# so it does not take the x64 one's name.
# prebuild:linux names the x64 canvas binding; this makes it the build's own.
export DOCCONV_TARGET_ARCH="$arch"

# Targets come first: they belong to build:linux's closing --linux.
builder_args=()
if ! command -v rpmbuild >/dev/null; then
  echo "note: rpmbuild is not installed (apt install rpm); building the AppImage and .deb only"
  builder_args+=(AppImage deb)
fi
builder_args+=("--$arch")
if [ "$arch" = arm64 ]; then
  builder_args+=('-c.appImage.artifactName=${name}-${version}-arm64.${ext}')
fi

step "Installing dependencies (npm ci)"
npm ci
# Electron 43 has no install script: it downloads its binary the first time
# it is required. Fetch it once here, or the test workers all start the
# download at once and leave a corrupt dist/ (resources.pak "past end").
node node_modules/electron/install.js

if [ "$checks" = 1 ]; then
  step "Type check"
  npm run typecheck
  step "Unit tests"
  npm test
fi

step "Building the Linux packages (npm run build:linux)"
# build:linux runs prebuild:linux (the linux-x64 canvas binding; an arm64
# machine already has its own from npm ci), the app build and
# electron-builder --linux, which gets the arguments after --.
npm run build:linux -- "${builder_args[@]}"

step "Checking the packaged canvas binding"
# Without its own binding the app still runs, and silently draws no PDF
# pictures (scripts/native-for-target.mjs); nothing else would say so.
unpacked="dist/linux-unpacked"
[ "$arch" = x64 ] || unpacked="dist/linux-$arch-unpacked"
binding="$unpacked/resources/app.asar.unpacked/node_modules/@napi-rs/canvas-linux-$arch-gnu/skia.linux-$arch-gnu.node"
[ -f "$binding" ] || fail "the package has no $arch canvas binding ($binding)"
echo "  $binding"

if [ "$e2e" = 1 ]; then
  step "Command-line checks (npm run test:cli)"
  npm run test:cli
  step "Window checks (npm run test:ui)"
  npm run test:ui
fi

step "Artifacts"
shopt -s nullglob
found=0
for f in dist/*-"$version"*.AppImage dist/*_"$version"_*.deb dist/*-"$version".*.rpm; do
  found=1
  # The file's own length (du can count blocks not yet written).
  size="$(stat -c %s "$f" | awk '{ printf "%.1f MB", $1 / 1048576 }')"
  sum="$(sha256sum "$f" | cut -d' ' -f1)"
  printf '  %s  %s\n  sha256 %s\n' "$root/$f" "$size" "$sum"
done
[ "$found" = 1 ] || fail "no Linux package for $version in dist/"
echo "  unpacked app: $root/$unpacked"
echo
echo "Run it with: chmod +x <AppImage> && ./<AppImage>"
