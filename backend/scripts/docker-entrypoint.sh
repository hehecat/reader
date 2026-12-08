#!/bin/sh
# 容器启动: 常驻拉起 camoufox 求解服务(后台守护), 再 exec 主进程。
#
# 为什么不用后端的惰性 spawn: spawn 的 stdout/stderr 被丢弃, 失败时没有任何可查线索;
# 且首次命中 Cloudflare 质询要等 spawn + 健康轮询(最长 20s)才开始求解, 期间抓取被拖慢。
# 这里常驻启动 + 崩溃自动重启(5s 退避), 日志留在 /tmp/camoufox-solver.log 便于排查。
# 主进程仍以 READER_CAMOUFOX_URL 指向它, 后端不再重复 spawn。
set -eu

SOLVER="${READER_CAMOUFOX_SCRIPT:-/usr/local/bin/camoufox_solver.py}"
SOLVER_PORT="${CAMOUFOX_SOLVER_PORT:-8196}"
SOLVER_LOG="/tmp/camoufox-solver.log"
# 显式禁用 camoufox 时（READER_CAMOUFOX_DISABLE=1/true/yes）直接跳过求解器，容器仅保留 ~20MB Rust 主进程
CAMOUFOX_DISABLE="$(printf '%s' "${READER_CAMOUFOX_DISABLE:-0}" | tr '[:upper:]' '[:lower:]')"
# 默认自启 HTTP 求解服务（惰性拉起浏览器）；禁用或指向外部求解器时设 CAMOUFOX_SOLVER_AUTOSTART=0
AUTOSTART="${CAMOUFOX_SOLVER_AUTOSTART:-1}"
# 默认关闭开机预热浏览器（避免常驻占用 500MB+ 内存）；需要首请求零冷启动时设 CAMOUFOX_SOLVER_PREWARM=1
PREWARM="${CAMOUFOX_SOLVER_PREWARM:-0}"

if [ "$CAMOUFOX_DISABLE" = "1" ] || [ "$CAMOUFOX_DISABLE" = "true" ] || [ "$CAMOUFOX_DISABLE" = "yes" ]; then
    AUTOSTART="0"
fi

if [ "$AUTOSTART" = "1" ] && [ -f "$SOLVER" ]; then
    (
        while true; do
            python3 "$SOLVER" --port "$SOLVER_PORT" --host 127.0.0.1 >>"$SOLVER_LOG" 2>&1 || true
            echo "[entrypoint] camoufox solver 退出, 5s 后重启" >>"$SOLVER_LOG"
            sleep 5
        done
    ) &
    if [ "$PREWARM" = "1" ]; then
        # 可选预热：等监听就绪(≤30s)后后台预热浏览器单例
        (
            for _ in $(seq 1 30); do
                python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$SOLVER_PORT/health', timeout=2)" 2>/dev/null && break
                sleep 1
            done
            python3 - "$SOLVER_PORT" >>"$SOLVER_LOG" 2>&1 <<'PY'
import json, sys, urllib.request
port = sys.argv[1]
req = urllib.request.Request(
    f"http://127.0.0.1:{port}/solve",
    data=json.dumps({"url": "https://www.gstatic.com/generate_204", "maxWaitMs": 15000}).encode(),
    headers={"Content-Type": "application/json"},
)
try:
    urllib.request.urlopen(req, timeout=180)
    print("[entrypoint] 浏览器预热完成")
except Exception as e:
    print(f"[entrypoint] 浏览器预热失败(不影响): {e}")
PY
        ) &
    fi
fi

exec "$@"
