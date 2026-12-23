#!/usr/bin/env bash
set -euo pipefail
guard=$(realpath "$(dirname "$0")/../check-auto-deploy.sh")
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
cd "$sandbox"
git init -q -b master
git config user.name test
git config user.email test@example.com
commit() {
  mkdir -p "$(dirname "$1")"
  echo update >> "$1"
  git add .
  git commit -qm update
}
check() {
  bash "$guard" v1.1.0 "backend:$1" "worker:$1" "frontend:${2:-$1}"
}
reject() {
  if check "$@" > result 2>&1; then
    echo "Unexpected approval for $*" >&2
    exit 1
  fi
  grep -q "Automatic deployment blocked" result
}
commit source
git tag v0.9.0
commit backend/app/alembic/baseline_versions/change.py
git tag v1.0.0
git tag v2.0.0
commit feature
GITHUB_SHA=$(git rev-parse HEAD)
export GITHUB_SHA
commit CHANGELOG.md
git tag v1.1.0
git update-ref refs/remotes/origin/master HEAD
check v1.0.0
reject v0.9.0
reject v1.0.0-hotfix.1
reject v1.0.0 v0.9.0
reject v1.1.0
reject v2.0.0
GITHUB_SHA=wrong reject v1.0.0
commit newer
git update-ref refs/remotes/origin/master HEAD
reject v1.0.0
