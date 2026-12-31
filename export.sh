#!/usr/bin/env bash
# For maintainers: rebuilds files/, t3code.patch and the T3CODE_ files from a T3 Code checkout with the canvas on it.
#
#   ./export.sh <checkout> <version>    e.g. ./export.sh ../t3-canvas-v0.1.18 v0.1.18
#
# Exports the checkout's committed work, compared with that T3 Code release tag.
set -euo pipefail

[ $# -eq 2 ] || { sed -n '2,6s/^# \{0,1\}//p' "$0" >&2; exit 2; }
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
checkout=$(cd "$1" && pwd)
version=$2

git -C "$checkout" merge-base --is-ancestor "$version" HEAD || {
  echo "error: $checkout is not based on $version." >&2
  exit 1
}
[ -z "$(git -C "$checkout" status --porcelain)" ] ||
  echo "warning: uncommitted changes in $checkout are left out." >&2

# install.sh only adds and edits files, so a deleted or renamed one needs a change there first.
other=$(git -C "$checkout" diff --no-renames --diff-filter=am --name-only "$version" HEAD)
[ -z "$other" ] || { echo "error: neither added nor modified:"$'\n'"$other" >&2; exit 1; }

rm -rf "$here/files"
mkdir "$here/files"
git -C "$checkout" diff --no-renames --diff-filter=A --name-only -z "$version" HEAD |
  xargs -0 git -C "$checkout" archive HEAD -- | tar -x -C "$here/files"
git -C "$checkout" diff --no-renames --diff-filter=M --no-color --no-ext-diff --full-index \
  "$version" HEAD >"$here/t3code.patch"
echo "$version" >"$here/T3CODE_VERSION"
git -C "$checkout" rev-parse "$version^{commit}" >"$here/T3CODE_COMMIT"
echo "Exported $(find "$here/files" -type f | wc -l) files and $(grep -c '^diff --git' "$here/t3code.patch") edits for $version."
