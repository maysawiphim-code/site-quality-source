#!/bin/sh
# สร้างไฟล์ SiteQuality-Server.exe สำหรับ Windows (ใช้ Node.js)
set -e
rm -rf build && mkdir -p build/vendor
npx -y esbuild@0.24 server.js --bundle --platform=node --target=node20 --outfile=build/server.js --log-level=warning
cp -r public build/public
cp apps-script.gs build/
cp -r node_modules/leaflet/dist build/vendor/leaflet
cat > build/package.json <<'J'
{ "name": "site-quality-server", "version": "1.0.0", "bin": "server.js", "pkg": { "assets": ["public/**/*", "vendor/**/*", "apps-script.gs"] } }
J
cd build && npx -y @yao-pkg/pkg@5 . --targets ${TARGET:-node20-win-x64} --output ../dist/${OUT:-SiteQuality-Server.exe}
