#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
out="$root/macos/build"
mkdir -p "$out"
stage=$(mktemp -d "$out/stage.XXXXXX")
trap 'rm -rf "$stage"' EXIT
image="$stage/image"
app="$image/Agent Ship.app"
resources="$app/Contents/Resources"
bin="$app/Contents/MacOS"
mkdir -p "$resources" "$bin"
runtime=node-v24.20.0-darwin-arm64
archive="$out/$runtime.tar.gz"
checksum=40e5607e5ecb3db9192723776da2d75d966260fc74a7a9e731c1bd67dda96bc8
if [[ ! -f "$archive" ]]; then
  curl --fail --silent --show-error --location "https://nodejs.org/dist/v24.20.0/$runtime.tar.gz" --output "$stage/runtime"
  echo "$checksum  $stage/runtime" | shasum -a 256 -c -
  mv "$stage/runtime" "$archive"
fi
echo "$checksum  $archive" | shasum -a 256 -c -
tar -xzf "$archive" -C "$stage" "$runtime/bin/node" "$runtime/LICENSE"
cp "$stage/$runtime/bin/node" "$bin/"
cp "$stage/$runtime/LICENSE" "$resources/Node-LICENSE"
cp LICENSE package.json "$resources/"
cp -R client server "$resources/"
cp macos/Info.plist "$app/Contents/"
python3 macos/icon.py "$stage/AgentShip.iconset"
iconutil -c icns "$stage/AgentShip.iconset" -o "$resources/AgentShip.icns"
xcrun swiftc -swift-version 5 -target arm64-apple-macos14.0 -O macos/AgentShip.swift -o "$bin/AgentShip"
codesign --force --sign - --timestamp=none "$bin/node"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"
ln -s /Applications "$image/Applications"
hdiutil create -quiet -srcfolder "$image" -volname "Agent Ship" -format UDZO -fs HFS+ "$stage/Agent-Ship.dmg"
mv "$stage/Agent-Ship.dmg" "$out/Agent-Ship.dmg"
echo "$out/Agent-Ship.dmg"
