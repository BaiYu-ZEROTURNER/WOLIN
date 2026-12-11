#!/bin/zsh
endpoint=http://127.0.0.1:14301/api/config
check_backend() {
  curl --noproxy '*' -fsS --max-time 3 "$endpoint" 2>/dev/null | grep -Eq '"mode"[[:space:]]*:[[:space:]]*"web"'
}
if check_backend; then
  print '14301 已连通 web 后端，可以在微信开发者工具点编译。'
  exit 0
fi
socket_dir=$(mktemp -d /tmp/wolin-ssh.XXXXXXXX) || exit 1
socket=$socket_dir/control
target=root@47.107.155.167
cleanup() {
  ssh -S "$socket" -O exit "$target" >/dev/null 2>&1
  rmdir "$socket_dir" 2>/dev/null
}
trap cleanup EXIT
trap 'exit 0' INT TERM HUP
print '保持此窗口开启即可自动重连。按 Ctrl+C 停止。使用密码登录时，重连可能需要再次输入密码。'
while true; do
  print '正在连接阿里云 SSH……'
  if ssh -M -S "$socket" -fN -o ConnectTimeout=12 -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
  -L 127.0.0.1:14301:127.0.0.1:4301 "$target"; then
    ready=0
    while ssh -S "$socket" -O check "$target" >/dev/null 2>&1; do
      if check_backend; then
        if (( ! ready )); then
          print '连接成功。请在历史订单页面点「重新加载」。'
        fi
        ready=1
      else
        if (( ready != -1 )); then
          print -u2 'SSH 隧道已建立，正在等待服务器 4301 的 web 接口响应。'
        fi
        ready=-1
      fi
      sleep 5
    done
  fi
  print -u2 'SSH 尚未连通或已断开，10 秒后重试。按 Ctrl+C 可停止。'
  sleep 10
done
