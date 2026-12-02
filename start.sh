#!/usr/bin/env bash
# 一键启动：装依赖（仅首次）→ 起真机服务（5178）→ 打开浏览器
#
#   ./start.sh                 正常启动
#   NO_BROWSER=1 ./start.sh    只起服务，不开浏览器（远程/无界面环境）
set -e
cd "$(dirname "$0")"

URL="http://127.0.0.1:5178/"
LOG="sim/work/server.log"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] 找不到 node，请先安装 Node.js 18+：https://nodejs.org" >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[1/3] 首次运行，安装依赖 ..."
  npm install --no-audit --no-fund
fi

listening() {
  netstat -ano 2>/dev/null | grep -i ':5178' | grep -qi 'LISTENING'
}

echo "[2/3] 检查真机服务 127.0.0.1:5178 ..."
if ! listening; then
  mkdir -p sim/work
  echo "启动服务（日志：$LOG）..."
  node sim/server.js > "$LOG" 2>&1 &
  SRV_PID=$!
  for i in $(seq 1 20); do
    sleep 1
    if listening; then break; fi
  done
  if ! listening; then
    kill "$SRV_PID" 2>/dev/null || true
    echo "[ERROR] 服务没起来，日志末尾：" >&2
    tail -20 "$LOG" >&2 2>/dev/null || true
    exit 1
  fi
  echo "服务已启动（PID $SRV_PID）"
else
  echo "服务已经在运行"
fi

if [ -n "${NO_BROWSER:-}" ]; then
  echo "[3/3] 跳过浏览器（NO_BROWSER=1）"
else
  echo "[3/3] 打开 $URL ..."
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) cmd.exe /c start "" "$URL" ;;
    Darwin)               open "$URL" ;;
    *)                    xdg-open "$URL" >/dev/null 2>&1 || true ;;
  esac
fi

echo
echo "编辑器：$URL"
echo "停止服务：结束 node sim/server.js 进程"
