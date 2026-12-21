#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ $# != 1 || "$1" != /* || "$1" != *.tar.gz ]]; then
    echo "Usage: $0 /absolute/path/to/dex-pool-explorer-linux-x64.tar.gz" >&2
    exit 2
fi
artifact="$1"
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT

cd "$project_root"
npm ci
npm run build
dotnet publish project.csproj -c Release -r linux-x64 --self-contained true -o "$stage"
mkdir -p "$stage/dist"
cp -R dist/client dist/pages "$stage/dist/"
cp dist/head.html "$stage/dist/"
chmod 0755 "$stage"
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$artifact" -C "$stage" .
