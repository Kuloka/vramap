#!/bin/sh
# Usage: ./build.sh 0.1.0
set -e
v=${1:-dev}
go vet ./... && go test ./...
python3 tools/demo.py
mkdir -p dist
for t in windows/amd64 linux/amd64 linux/arm64; do
  os=${t%/*}; arch=${t#*/}; ext=; [ "$os" = windows ] && ext=.exe
  CGO_ENABLED=0 GOOS=$os GOARCH=$arch go build -trimpath -ldflags "-s -w -X main.version=$v" -o "dist/gpuboard-$os-$arch$ext" .
done
ls -l dist
