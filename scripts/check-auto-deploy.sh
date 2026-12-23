#!/usr/bin/env bash
# Run inside the production deployment lock, before any cluster mutation.
set -euo pipefail
target=$1
shift
reject() {
  echo "::error::Automatic deployment blocked. $* Use the reviewed manual workflow." >&2
  exit 1
}

semver='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
[[ $target =~ $semver && $# == 3 ]] || reject "Expected a release tag and three live images."
live=${1##*:}
[[ $live =~ $semver ]] || reject "Production is on an unknown tag or hotfix."
for image in "$@"; do
  [[ $image == *":$live" ]] || reject "Production is on mixed versions."
done

# Semantic release adds one version/changelog commit after the tested push.
release=$(git rev-parse "refs/tags/$target^{commit}")
[[ $(git rev-parse refs/remotes/origin/master) == "$release" ]] || reject "Master advanced."
[[ $(git show -s --format=%P "$release") == "$GITHUB_SHA" ]] || reject "Unexpected release parent."
git diff --quiet "$GITHUB_SHA" "$release" -- . ':!CHANGELOG.md' ':!backend/pyproject.toml' ':!backend/uv.lock' ':!frontend/package.json' ||
  reject "Unexpected files in release commit."

base="refs/tags/$live"
[[ $live != "$target" && $(printf '%s\n' "$live" "$target" | sort -V | tail -1) == "$target" ]] ||
  reject "Target must be newer than production."
git merge-base --is-ancestor "$base" "$release" || reject "Production tag is outside the release history."
git diff --quiet "$base" "$release" -- backend/app/alembic backend/alembic.ini deployment ||
  reject "Database or infrastructure changes since $live require manual review."
echo "Validated $live -> $target"
