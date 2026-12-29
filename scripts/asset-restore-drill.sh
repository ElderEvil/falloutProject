#!/usr/bin/env bash
# Exercise a current-object backup and restore between disposable local RustFS servers.
set -euo pipefail
umask 077
scratch=$(mktemp -d)
server=
cleanup() {
  if [[ -n $server ]]; then podman rm -f "$server" >/dev/null; fi
  rm -rf "$scratch"
}
trap cleanup EXIT

export AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null AWS_EC2_METADATA_DISABLED=true
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER="" NO_PROXY=127.0.0.1 no_proxy=127.0.0.1
unset AWS_SESSION_TOKEN AWS_PROFILE AWS_DEFAULT_PROFILE
s3() { aws --endpoint-url "$endpoint" s3 "$@"; }

start_empty() {
  export RUSTFS_ROOT_USER=drilluser
  RUSTFS_ROOT_PASSWORD=$(openssl rand -hex 24)
  export RUSTFS_ROOT_PASSWORD AWS_ACCESS_KEY_ID=$RUSTFS_ROOT_USER AWS_SECRET_ACCESS_KEY=$RUSTFS_ROOT_PASSWORD
  server=$(podman run --rm -d -p 127.0.0.1::9000 -e RUSTFS_REGION=us-east-1 -e RUSTFS_ROOT_USER -e RUSTFS_ROOT_PASSWORD "$image")
  endpoint="http://$(podman port "$server" 9000/tcp)"
  [[ $endpoint == http://127.0.0.1:* ]]
  for _ in {1..45}; do
    if curl -fs "$endpoint/health" >/dev/null; then
      s3 mb s3://drill-assets
      return
    fi
    sleep 1
  done
  echo "RustFS did not become ready" >&2
  return 1
}

image=$(podman image inspect docker.io/rustfs/rustfs:latest --format '{{.Id}}')
cd "$scratch"
mkdir -p source/{portraits,audio}
openssl rand 4096 > 'source/portraits/scout one.webp'
openssl rand 32768 > source/audio/scout.ogg
start_empty
s3 cp source s3://drill-assets --recursive --only-show-errors
s3 cp s3://drill-assets backup --recursive --only-show-errors
diff -r source backup
podman rm -f "$server" >/dev/null
server=
start_empty
s3 cp backup s3://drill-assets --recursive --only-show-errors
s3 cp s3://drill-assets restored --recursive --only-show-errors
diff -r source restored
echo "Restored both synthetic objects with identical keys and bytes."
