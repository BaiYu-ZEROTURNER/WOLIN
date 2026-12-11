'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ShopStore, field, reject, id } = require('./store');
const Checkout = require('./checkout');
const { createWechat, loginWechat } = require('./wechat');

const root = path.resolve(__dirname, '..');
const mode = process.env.SHOP_MODE || 'preview';
if (!['preview', 'live', 'web'].includes(mode)) throw new Error('SHOP_MODE 只能为 preview、web 或 live');
const host = process.env.SHOP_HOST || '127.0.0.1';
const port = Number(process.env.SHOP_PORT || 4300);
const local = ['localhost', '127.0.0.1', '::1'].includes(host);
const password = process.env.SHOP_ADMIN_PASSWORD || crypto.randomBytes(15).toString('base64url');
if ((!local || mode !== 'preview') && (!process.env.SHOP_ADMIN_PASSWORD || password.length < 8)) {
  throw new Error('请设置至少 8 字符的 SHOP_ADMIN_PASSWORD');
}
const wechat = mode === 'live' ? createWechat() : null;
const data = path.join(path.resolve(process.env.SHOP_DATA || path.join(root, 'data')), mode);
const uploads = path.join(data, 'uploads');
fs.mkdirSync(uploads, { recursive: true, mode: 0o700 });
const store = new ShopStore(path.join(data, 'shop.sqlite'), mode);
const checkout = new Checkout(store, wechat);
const digest = value => crypto.createHash('sha256').update(value).digest();
const tokenKey = token => digest(token).toString('hex');
const passwordHash = digest(password);
const adminSessions = new Map();
const attempts = new Map();

function limit(req, activity, max, windowMs) {
  const key = activity + '-' + req.socket.remoteAddress;
  let entry = attempts.get(key);
  if (!entry || Date.now() > entry.until) {
    entry = { count: 0, until: Date.now() + windowMs };
    attempts.set(key, entry);
  }
  if (++entry.count > max) reject(429, '请求过于频繁，请稍后重试');
}
async function rawBody(req, max = 100 * 1024) {
  if (Number(req.headers['content-length']) > max) reject(413, '上传内容过大');
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > max) reject(413, '上传内容过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function json(req, max) {
  if (!(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) reject(415, '请求应使用 JSON');
  const raw = await rawBody(req, max);
  let data;
  try { data = JSON.parse(raw.toString() || '{}'); }
  catch { reject(400, '请求内容格式错误'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) reject(400, '请求内容格式错误');
  return data;
}
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
};
async function staticFile(req, res, base, relative, immutable = false) {
  if (!['GET','HEAD'].includes(req.method)) reject(405, '仅支持读取文件');
  const filename = path.resolve(base, relative);
  if (!filename.startsWith(base + path.sep) || relative.split('/').some(part => part.startsWith('.'))) reject(404, '文件不存在');
  const type = mime[path.extname(filename)];
  if (!type) reject(404, '文件不存在');
  let stat;
  try { stat = await fs.promises.stat(filename); }
  catch { reject(404, '文件不存在'); }
  if (!stat.isFile()) reject(404, '文件不存在');
  const etag = '"' + stat.size + '-' + Math.trunc(stat.mtimeMs) + '"';
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return; }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filename).on('error', () => res.destroy()).pipe(res);
}
function currentOwner(req) {
  const raw = (req.headers.authorization || '').match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!raw) reject(401, '请先登录');
  const session = store.db.prepare('SELECT owner FROM sessions WHERE token=? AND expires>?').get(tokenKey(raw), Date.now());
  if (!session) reject(401, '登录已过期，请重新登录');
  return session.owner;
}
function guardAdminOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') reject(403, '请求来源无效');
  if (req.headers.origin) {
    let origin;
    try { origin = new URL(req.headers.origin); } catch { reject(403, '请求来源无效'); }
    if (origin.host !== req.headers.host) reject(403, '请求来源无效');
  }
}
function currentAdmin(req) {
  const cookie = (req.headers.cookie || '').match(/(?:^|;\s*)shop_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!cookie || (adminSessions.get(tokenKey(cookie)) || 0) < Date.now()) reject(401, '请登录管理后台');
  return tokenKey(cookie);
}
async function upload(input) {
  const encoded = input.base64;
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > 7 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) reject(400, '图片内容无效');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > 5 * 1024 * 1024) reject(413, '请使用 5 MB 以内的图片');
  const signature = bytes.subarray(0,12).toString('hex');
  let ext;
  if (signature.startsWith('ffd8ff')) ext = 'jpg';
  if (signature.startsWith('89504e470d0a1a0a')) ext = 'png';
  if (signature.startsWith('52494646') && signature.endsWith('57454250')) ext = 'webp';
  if (!ext) reject(400, '请选择 JPG、PNG 或 WebP 图片');
  const name = id() + '.' + ext;
  await fs.promises.writeFile(path.join(uploads, name), bytes, { flag: 'wx', mode: 0o600 });
  return { image: '/uploads/' + name };
}
async function adminRoute(req, res, route) {
  guardAdminOrigin(req);
  const method = req.method;
  if (route === '/login' && method === 'POST') {
    const input = await json(req);
    const loginKey = 'admin-login-' + req.socket.remoteAddress;
    const prior = attempts.get(loginKey);
    if (prior?.count >= 12 && prior.until > Date.now()) reject(429, '登录尝试过于频繁，请稍后重试');
    if (typeof input.password !== 'string' || !crypto.timingSafeEqual(digest(input.password), passwordHash)) {
      limit(req, 'admin-login', 12, 60000);
      reject(401, '管理员密码有误');
    }
    attempts.delete(loginKey);
    const token = crypto.randomBytes(32).toString('hex');
    adminSessions.set(tokenKey(token), Date.now() + 8 * 3600000);
    res.setHeader('Set-Cookie', 'shop_session=' + token + '; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=28800' + (mode === 'live' ? '; Secure' : ''));
    return { ok: true };
  }
  const session = currentAdmin(req);
  if (route === '/logout' && method === 'POST') {
    adminSessions.delete(session);
    res.setHeader('Set-Cookie', 'shop_session=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0');
    return { ok: true };
  }
  if (route === '/data' && method === 'GET') return store.adminData(mode);
  if (route === '/upload' && method === 'POST') return upload(await json(req, 7 * 1024 * 1024 + 100));
  if (route === '/content' && method === 'POST') return store.saveContent(await json(req));
  if (route === '/products' && method === 'POST') return store.saveProduct(await json(req));
  const order = route.match(/^\/orders\/([a-f0-9]{32})\/(ship|refund)$/);
  if (order && method === 'POST') {
    const input = await json(req);
    return checkout.exclusive(order[1], () => order[2] === 'ship'
      ? store.updateOrder(order[1], '已发货', input.tracking)
      : checkout.refund(store.order(order[1])));
  }
  reject(404, '接口不存在');
}
async function route(req, res) {
  const method = req.method;
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (mode === 'preview' && local && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')) reject(403, '请使用本机地址访问');
  if (p === '/' || p === '/preview' || p === '/admin') {
    res.writeHead(302, { Location: p.startsWith('/admin') ? '/admin/' : (mode === 'web' ? '/website/' : '/preview/') });
    res.end();
    return;
  }
  if (p === '/admin.js' || p === '/admin.css') return staticFile(req, res, path.join(root,'admin'), p === '/admin.js' ? 'app.js' : 'style.css');
  const staticMatch = p.match(/^\/(admin|preview|website|assets|uploads)\/(.*)$/);
  if (staticMatch) {
    const folders = { admin: path.join(root,'admin'), preview: path.join(root,'preview'), website: path.join(root,'website'), assets: path.join(root,'miniprogram/assets'), uploads };
    const [, group, name] = staticMatch;
    if (group === 'preview' && mode !== 'preview') reject(404, '预览未开启');
    return staticFile(req, res, folders[group], name || 'index.html', group === 'uploads');
  }
  if (p.startsWith('/api/admin/')) return adminRoute(req, res, p.slice('/api/admin'.length));
  if (p === '/api/config' && method === 'GET') return { mode };
  if (p === '/api/products' && method === 'GET') return store.products();
  if (p === '/api/content' && method === 'GET') return store.content();
  if (p === '/api/session' && method === 'POST') {
    limit(req, 'session', 100, 60000);
    const input = await json(req);
    const owner = mode === 'preview' ? id() : await loginWechat(input.code);
    const token = crypto.randomBytes(32).toString('hex');
    store.db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(tokenKey(token), owner, Date.now() + 30 * 86400000);
    return { token };
  }
  if (p === '/api/orders' && method === 'GET') {
    const orders = store.orders(currentOwner(req));
    if (url.searchParams.get('view') === 'history') return { orders, canManage: mode !== 'web' };
    return orders;
  }
  if (mode === 'web' && p !== '/api/inquiries') reject(404, '接口不存在');
  if (p === '/api/wechat/notify' && method === 'POST') {
    await checkout.notification(req.headers, await rawBody(req));
    res.writeHead(204);
    res.end();
    return;
  }
  if (p === '/api/inquiries' && method === 'POST') {
    limit(req, 'inquiry', 40, 60000);
    return store.inquire(await json(req));
  }
  if (p === '/api/orders' && method === 'POST') {
    limit(req, 'order', 80, 60000);
    const owner = currentOwner(req);
    return store.createOrder(owner, await json(req));
  }
  const action = p.match(/^\/api\/orders\/([a-f0-9]{32})\/(pay|sync|cancel)$/);
  if (action && method === 'POST') {
    const owner = currentOwner(req);
    return checkout.exclusive(action[1], () => {
      const row = store.order(action[1], owner);
      if (action[2] === 'sync') return checkout.sync(row);
      if (action[2] === 'cancel') return checkout.cancel(row);
      return checkout.pay(row, owner);
    });
  }
  reject(404, '接口不存在');
}
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const value = await route(req, res);
    if (value === undefined || res.headersSent) return;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  } catch (error) {
    if (res.headersSent) return res.destroy();
    if (!error.status) console.error('请求失败', error);
    res.writeHead(error.status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: error.status ? error.message : '服务器暂时不可用' }));
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;
let sweeping = false;
const timer = setInterval(async () => {
  if (sweeping) return;
  sweeping = true;
  try {
    const now = Date.now();
    for (const [key, expiry] of adminSessions) if (expiry <= now) adminSessions.delete(key);
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    store.db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
    await checkout.expire();
  } finally { sweeping = false; }
}, 30000).unref();
server.on('close', () => clearInterval(timer));
server.listen(port, host, () => {
  const base = 'http://' + host + ':' + server.address().port;
  console.log('管理后台 ' + base + '/admin/');
  if (mode === 'preview') console.log('买家预览 ' + base + '/preview/');
  if (!process.env.SHOP_ADMIN_PASSWORD) console.log('本次后台临时密码 ' + password);
});
