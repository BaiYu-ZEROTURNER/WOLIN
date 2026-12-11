#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e "require('node:sqlite').DatabaseSync" 2>/dev/null; then
  print '请安装 Node.js 24 LTS，然后重新打开此文件。'
  read -r '?按回车退出'
  exit 1
fi
export SHOP_HOST=127.0.0.1
export SHOP_PORT="${SHOP_PORT:-14303}"
export SHOP_MODE=preview
umask 077
mkdir -p .local
if [[ ! -s .local/admin-password ]]; then
  node -e "process.stdout.write(require('node:crypto').randomBytes(15).toString('base64url'))" > .local/admin-password
fi
export SHOP_ADMIN_PASSWORD="$(cat .local/admin-password)"
print "顾客预览  http://127.0.0.1:$SHOP_PORT/preview/"
print "管理后台  http://127.0.0.1:$SHOP_PORT/admin/"
print "本机管理员密码  $SHOP_ADMIN_PASSWORD"
if curl --max-time 2 -fsS "http://127.0.0.1:$SHOP_PORT/api/config" 2>/dev/null | grep -q '"mode":"preview"'; then
  print '预览服务已在运行。'
  open "http://127.0.0.1:$SHOP_PORT/preview/"
  read -r '?按回车关闭此窗口'
  exit 0
fi
print '保持此窗口开启。按 Control+C 停止服务。'
exec node server/app.js
