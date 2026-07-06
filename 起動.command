#!/bin/bash
# ダブルクリックでサービスを起動し、ブラウザを開く
cd "$(dirname "$0")"
# nvm の node を探す（GUI起動だとPATHが通っていないため）
if ! command -v node >/dev/null 2>&1; then
  export NVM_DIR="$HOME/.nvm"
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
fi
# それでも無ければ既知のパスを追加
export PATH="$HOME/.nvm/versions/node/v22.20.0/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

echo "サービスを起動します…"
( sleep 1.5 && open "http://localhost:4321" ) &
node server.js
