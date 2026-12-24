#!/bin/sh
# Usage: ./build.sh 0.1.0
# Needs Go, Node and Python. The page is built first because Go embeds web/.
# The desktop app is built for the system this runs on: the installer on Windows, the .deb files on Linux.
set -e
v=${1:-0.0.0-dev}
(cd ui && npm ci --no-audit --no-fund && npm run build && npm test)
go vet ./... && go test ./...
py=python3; $py -c '' 2>/dev/null || py=python # on Windows python3 may be only a link to the store
$py tools/demo.py
rm -rf dist app/server
mkdir -p dist
for t in windows/amd64/win-x64 linux/amd64/linux-x64 linux/arm64/linux-arm64; do
  os=${t%%/*}; app=${t##*/}; arch=${t#*/}; arch=${arch%/*}; ext=; [ "$os" = windows ] && ext=.exe
  CGO_ENABLED=0 GOOS=$os GOARCH=$arch go build -trimpath -ldflags "-s -w -X main.version=$v" -o "dist/vramap-$os-$arch$ext" .
  mkdir -p "app/server/$app" && cp "dist/vramap-$os-$arch$ext" "app/server/$app/vramap$ext"
done
cd app && npm ci --no-audit --no-fund
case $(uname -s) in Linux) to="--linux --x64 --arm64" ;; *) to="--win --x64" ;; esac
npx electron-builder $to --publish never -c.extraMetadata.version="$v"
ls -l ../dist ../dist/app
