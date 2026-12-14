#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
INPUT="${1:?Usage: repack-video-ux.sh input.ipa output.ipa signing-identity}"
OUTPUT="${2:?Missing output IPA}"
IDENTITY="${3:?Missing signing identity}"
BUILD="${MINOTV_REPACK_DIR:-$ROOT/build/video-ux-repack}"
mkdir -p "$BUILD" "$(dirname "$OUTPUT")"
cd "$ROOT"
bunx tsc --noEmit
python3 - "$INPUT" "$BUILD" <<'PY'
import pathlib,shutil,sys,zipfile
base=pathlib.Path(sys.argv[2]);payload=base/'Payload'
if payload.exists():shutil.rmtree(payload)
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    for name in z.namelist():
        if name.startswith('Payload/'):
            dest=(base/name).resolve()
            if not dest.is_relative_to(base.resolve()):raise ValueError('Invalid archive path')
            z.extract(name,base)
apps=list(payload.glob('*.app'))
assert len(apps)==1
assert (apps[0]/'embedded.mobileprovision').exists()
(base/'app-path').write_text(str(apps[0]))
PY
APP="$(cat "$BUILD/app-path")"
EXPO_TV=0 NODE_ENV=production bunx expo export:embed --platform ios --entry-file index.ts --dev false --bytecode --bundle-output "$APP/main.jsbundle" --assets-dest "$APP"
EXPO_TV=0 NODE_ENV=production node node_modules/expo-constants/scripts/getAppConfig.js "$ROOT" "$APP/EXConstants.bundle" ios false production
python3 - "$APP" "$ROOT/app.json" <<'PY'
import json,pathlib,plistlib,sys
app=pathlib.Path(sys.argv[1]);config=json.load(open(sys.argv[2]))['expo']
p=app/'Info.plist';info=plistlib.load(p.open('rb'))
assert info['CFBundleIdentifier']==config['ios']['bundleIdentifier']
info['CFBundleShortVersionString']=config['version'];info['CFBundleVersion']=config['ios']['buildNumber']
plistlib.dump(info,p.open('wb'))
PY
codesign -d --entitlements :- "$APP" > "$BUILD/entitlements.plist" 2>/dev/null
chmod +x "$APP/MinoTV"
# Resource changes invalidate the enclosing app signature, not the unchanged nested frameworks.
codesign --force --sign "$IDENTITY" --entitlements "$BUILD/entitlements.plist" "$APP"
codesign --verify --deep --strict "$APP"
python3 - "$APP" "$OUTPUT" <<'PY'
import hashlib,pathlib,plistlib,sys,zipfile
app=pathlib.Path(sys.argv[1]);out=pathlib.Path(sys.argv[2])
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
    for p in sorted(app.rglob('*')):
        if p.is_file():z.write(p,'Payload/'+app.name+'/'+p.relative_to(app).as_posix())
with zipfile.ZipFile(out) as z:
    assert z.testzip() is None
    info=plistlib.loads(z.read('Payload/'+app.name+'/Info.plist'))
print(f"{out}\nversion={info['CFBundleShortVersionString']} build={info['CFBundleVersion']}\nMiB={out.stat().st_size/1048576:.2f}\nSHA256={hashlib.sha256(out.read_bytes()).hexdigest()}")
PY
