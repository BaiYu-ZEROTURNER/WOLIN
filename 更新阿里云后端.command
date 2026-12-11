#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

expected_mode=${1:-web}
case "$expected_mode" in
  web|live) ;;
  *) echo '用法：更新阿里云后端.command [web|live]' >&2; exit 2 ;;
esac

remote_script=$(cat <<'REMOTE'
set -euo pipefail
expected_mode=$1
unit=wolin-web
dest=/opt/wolin-web
api=http://127.0.0.1:4301/api
exec 9>/run/lock/wolin-order-update.lock
flock -n 9 || { echo '另一次更新正在进行' >&2; exit 1; }
test "$(systemctl show -p WorkingDirectory --value "$unit")" = "$dest"
test -f "$dest/server/app.js"
stage=$(mktemp -d "$dest/.backend-update.XXXXXXXX")
backup=
switched=0
finish() {
  status=$?
  trap - EXIT
  set +e
  if (( status != 0 && switched )); then
    if [[ -d "$stage/previous" ]]; then
      if [[ -d "$dest/server" ]]; then mv "$dest/server" "$stage/failed" || exit 1; fi
      mv "$stage/previous" "$dest/server" || exit 1
      systemctl restart "$unit" || echo '旧版服务重启失败，请检查 systemctl status wolin-web' >&2
      echo "已恢复原服务代码，备份位于 $backup" >&2
    fi
  fi
  rm -rf -- "$stage"
  exit "$status"
}
trap finish EXIT
tar -xzf - -C "$stage"
chmod -R a+rX "$stage/server"
test -f "$stage/server/app.js"
while IFS= read -r -d '' file; do
  "$dest/node" --check "$file"
done < <(find "$stage/server" -type f -name '*.js' -print0)
backup=$(mktemp -d /var/backups/wolin-backend.XXXXXXXX)
cp -a "$dest/server" "$backup/"
switched=1
mv "$dest/server" "$stage/previous"
mv "$stage/server" "$dest/server"
systemctl restart "$unit"
config=$(curl --retry 8 --retry-connrefused --max-time 4 -fsS "$api/config")
test "$config" = "$(printf '{"mode":"%s"}' "$expected_mode")"
test "$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "$api/orders")" = 401
echo "阿里云后端已更新，配置和订单接口检查通过。代码备份位于 $backup"
REMOTE
)
export COPYFILE_DISABLE=1
tar -czf - --exclude='server/test' --exclude='._*' server |
  ssh -o ConnectTimeout=8 root@47.107.155.167 "bash -c $(printf '%q' "$remote_script") -- $expected_mode"
