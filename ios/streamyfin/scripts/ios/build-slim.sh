#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD="${MINOTV_BUILD_DIR:-$ROOT/build/slim-ios}"
VERSION="$(node -p "require('$ROOT/app.json').expo.version")"
OUTPUT="${MINOTV_IPA_OUTPUT:-$BUILD/MinoTV-$VERSION-video-only.ipa}"
mkdir -p "$BUILD" "$(dirname "$OUTPUT")"
cd "$ROOT"
bun install --frozen-lockfile
bunx tsc --noEmit
EXPO_TV=0 NODE_ENV=production bunx expo prebuild --platform ios --no-install
(cd ios && pod install)
EXPO_TV=0 NODE_ENV=production xcodebuild \
  -workspace ios/MinoTV.xcworkspace -scheme MinoTV \
  -configuration Release -sdk iphoneos -destination 'generic/platform=iOS' \
  -derivedDataPath "$BUILD/DerivedData" -archivePath "$BUILD/MinoTV.xcarchive" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO \
  STRIP_INSTALLED_PRODUCT=YES COPY_PHASE_STRIP=YES \
  GCC_GENERATE_DEBUGGING_SYMBOLS=NO archive
python3 - "$BUILD/MinoTV.xcarchive/Products/Applications/MinoTV.app" "$OUTPUT" <<'PY'
import pathlib, subprocess, sys, zipfile, plistlib
app, output = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
strip = subprocess.check_output(['xcrun', '--find', 'strip'], text=True).strip()
for p in app.rglob('*'):
    if not p.is_file():
        continue
    with p.open('rb') as f:
        magic = f.read(4)
    if magic in (b'\xcf\xfa\xed\xfe', b'\xfe\xed\xfa\xcf', b'\xca\xfe\xba\xbe'):
        subprocess.run([strip, '-S', '-x', str(p)], check=True)
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in sorted(app.rglob('*')):
        if p.is_file():
            z.write(p, 'Payload/' + app.name + '/' + p.relative_to(app).as_posix())
with zipfile.ZipFile(output) as z:
    assert z.testzip() is None
    info = plistlib.loads(z.read('Payload/' + app.name + '/Info.plist'))
    assert info['CFBundleIdentifier'] == 'com.pengcheng.vodbox'
    for font in ('NotoSansCJKsc-Regular.otf', 'NotoSans-Regular.ttf', 'NotoSansArabic-Regular.ttf', 'NotoSansHebrew-Regular.ttf'):
        assert 'Payload/' + app.name + '/' + font in z.namelist(), font
print(f'{output}: {output.stat().st_size / 1048576:.2f} MiB')
PY
