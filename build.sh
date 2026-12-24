#!/bin/sh
# Usage: ./build.sh 0.1.0
# Needs Go, Node and Python. The page is built first because Go embeds web/.
set -e
v=${1:-dev}
(cd ui && npm ci --no-audit --no-fund && npm run build)
go vet ./... && go test ./...
py=python3; $py -c '' 2>/dev/null || py=python # on Windows python3 may be only a link to the store
$py tools/demo.py
mkdir -p dist
for t in windows/amd64 linux/amd64 linux/arm64; do
  os=${t%/*}; arch=${t#*/}; ext=; [ "$os" = windows ] && ext=.exe
  CGO_ENABLED=0 GOOS=$os GOARCH=$arch go build -trimpath -ldflags "-s -w -X main.version=$v" -o "dist/gpuboard-$os-$arch$ext" .
done
ls -l dist
