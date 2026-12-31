#!/usr/bin/env bash
# Downloads T3 Code's source, adds ThreadCanvas, and builds the web app.
#
#   ./install.sh [folder]    default folder: ./build/t3code-<version>
#
# Run it again to update or to retry. That resets the source in the folder, so do not edit it there.
set -euo pipefail

usage() { sed -n '2,6s/^# \{0,1\}//p' "$0"; }
fail() { echo "error: $*" >&2; exit 1; }

case "${1:-}" in -h | --help) usage; exit 0 ;; esac
[ $# -le 1 ] || { usage >&2; exit 2; }

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
version=$(cat "$here/T3CODE_VERSION")
commit=$(cat "$here/T3CODE_COMMIT")
target=${1:-"$here/build/t3code-$version"}

command -v git >/dev/null || fail "git is not installed."
command -v vp >/dev/null || fail "Vite+ (vp) is not installed. See https://viteplus.dev/guide/"
# Only a folder this script made has the marker, so no other one is ever reset.
marker=.git/threadcanvas
[ ! -e "$target" ] || [ -e "$target/$marker" ] ||
  fail "$target already exists. Move it away or choose another folder."

mkdir -p "$target"
target=$(cd "$target" && pwd)
git init --quiet "$target"
touch "$target/$marker"

# By commit, not by tag: a tag can be moved to other code later.
if ! git -C "$target" cat-file -e "$commit^{commit}" 2>/dev/null; then
  echo "Downloading T3 Code $version..."
  git -C "$target" fetch --quiet --depth 1 https://github.com/pingdotgg/t3code.git "$commit"
fi
git -C "$target" -c advice.detachedHead=false checkout --quiet --force --detach "$commit"
# Takes out what an earlier run added. Ignored files, such as installed packages, stay.
git -C "$target" clean --quiet -fd

echo "Adding ThreadCanvas..."
git -C "$target" apply "$here/t3code.patch"
cp -R "$here/files/." "$target/"

echo "Installing dependencies and building..."
# Only what the web app needs: the mobile apps and server would double the download.
# The version is passed in because the build otherwise reads it from the release tag, not fetched here.
(cd "$target" && vp i --filter '@t3tools/monorepo' --filter '@t3tools/web...' &&
  cd apps/web && APP_VERSION="${version#v}" vp build)

cat <<DONE

Done. In T3 Code ${version#v}, open View > Use Custom Frontend... and choose:

  $target/apps/web/dist

To go back, use View > Restore Bundled Frontend.
DONE
