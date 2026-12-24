#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

APP_NAME="Rudolf Alpine 3D"
APP_BUNDLE="$ROOT_DIR/macos-dist/${APP_NAME}.app"
DMG_STAGE="$ROOT_DIR/macos-dist/dmg-stage"
DMG_OUT="$ROOT_DIR/macos-dist/Rudolf-Alpine-3D-AppleSilicon.dmg"

echo "==> Building production web bundle..."
pnpm build

echo "==> Creating native Apple Silicon (arm64) .app bundle..."
rm -rf "$APP_BUNDLE" "$DMG_STAGE" "$DMG_OUT"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources/web"

swiftc \
  -O \
  -target arm64-apple-macosx13.0 \
  -framework Cocoa \
  -framework WebKit \
  "$ROOT_DIR/src-macos/main.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/RudolfAlpine3D"

cp -R "$ROOT_DIR/dist/." "$APP_BUNDLE/Contents/Resources/web/"
cp "$ROOT_DIR/src-tauri/icons/icon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

cat <<'PLIST' > "$APP_BUNDLE/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>ru</string>
  <key>CFBundleDisplayName</key>
  <string>Альпы Рудольфа</string>
  <key>CFBundleExecutable</key>
  <string>RudolfAlpine3D</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.rudolfalpine.game</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Rudolf Alpine 3D</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>2</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.sports-games</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key>
  <false/>
</dict>
</plist>
PLIST

echo "==> Ad-hoc code-signing Apple Silicon bundle..."
codesign --force --deep --sign - "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"

echo "==> Packaging compressed Apple Silicon DMG..."
mkdir -p "$DMG_STAGE"
cp -R "$APP_BUNDLE" "$DMG_STAGE/"
ln -s /Applications "$DMG_STAGE/Applications"
hdiutil create -volname "$APP_NAME" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_OUT"
rm -rf "$DMG_STAGE"

file "$APP_BUNDLE/Contents/MacOS/RudolfAlpine3D"
ls -lh "$DMG_OUT"
