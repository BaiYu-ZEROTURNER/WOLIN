#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
target=root@47.107.155.167
remote=$(ssh "$target" 'mktemp -d /tmp/wolin-web.XXXXXXXX')
[[ $remote =~ ^/tmp/wolin-web\.[[:alnum:]]+$ ]]
tar -czf - website server admin miniprogram/assets deploy/linux/wolin-web.nginx.conf |
  ssh "$target" "tar -xzf - -C '$remote'"
ssh "$target" bash -s -- "$remote" <<'REMOTE'
set -euo pipefail
src=$1
command -v nginx >/dev/null
command -v certbot >/dev/null
node_bin=$(command -v node || true)
if [[ -z "$node_bin" ]]; then
  pid=$(ss -Hltnp 'sport = :4300' | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1)
  node_bin=$(readlink -f "/proc/${pid:?找不到运行中的后端}/exe")
fi
"$node_bin" -e "require('node:sqlite')"
dest=/opt/wolin-web
install -d "$dest" /etc/wolin-web
install -m 755 "$node_bin" "$dest/node.next"
mv "$dest/node.next" "$dest/node"
cp -R "$src"/{website,server,admin,miniprogram} "$dest/"
chmod -R a+rX "$dest"/{website,server,admin,miniprogram}
if [[ ! -e /etc/wolin-web/site.env ]]; then
  (umask 077; echo "SHOP_ADMIN_PASSWORD=$(openssl rand -hex 24)" > /etc/wolin-web/site.env)
fi
cat > /etc/systemd/system/wolin-web.service <<'UNIT'
[Unit]
Description=Wolin brand website
After=network.target
[Service]
DynamicUser=yes
StateDirectory=wolin-web
WorkingDirectory=/opt/wolin-web
Environment=SHOP_MODE=web SHOP_PORT=4301 SHOP_HOST=127.0.0.1 SHOP_DATA=/var/lib/wolin-web
EnvironmentFile=/etc/wolin-web/site.env
ExecStart=/opt/wolin-web/node /opt/wolin-web/server/app.js
Restart=on-failure
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable wolin-web
systemctl restart wolin-web
curl --retry 5 --retry-connrefused -fsS http://127.0.0.1:4301/website/ >/dev/null
conf=/etc/nginx/conf.d/wolin-web.conf
if [[ ! -e "$conf" ]]; then
  if nginx -T 2>/dev/null | grep -E 'server_name[^;]*[[:space:]]wolinbrand\.com([[:space:];])' >/dev/null; then
    echo '已有根域名配置，请先核对该站点配置。' >&2
    exit 1
  fi
  install -m 644 "$src/deploy/linux/wolin-web.nginx.conf" "$conf"
fi
nginx -t
systemctl reload nginx
REMOTE
ssh -t "$target" 'certbot --nginx --redirect -d wolinbrand.com'
curl -fsS https://wolinbrand.com/ | grep -q 'website/app.js'
echo '官网 HTTPS 首页验证通过'
