#!/bin/zsh
set -e
cd "${0:A:h}"
export NEXT_TELEMETRY_DISABLED=1
if ! command -v npm >/dev/null || ! node -e 'if (Number(process.versions.node.split(".")[0])<22) process.exit(1)'; then
  echo '请先安装 Node.js 22.18 或更高版本。'
  exit 1
fi
if ! test -x node_modules/.bin/tsx; then npm ci; fi
if ! test -f .next/BUILD_ID; then npm run build; fi
export PORT="${PORT:-3311}"
(
 for i in {1..45}; do
  if curl -fsS "http://127.0.0.1:$PORT/api/account" 2>/dev/null | grep -q '"funded"'; then
   open "http://127.0.0.1:$PORT/"
   break
  fi
  sleep 1
 done
) &
npm start
