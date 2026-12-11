const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const project = path.resolve(__dirname, '..');

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function startServer(directory, port, password) {
  const proc = spawn(process.execPath, ['server/app.js'], {
    cwd: project,
    env: { ...process.env, SHOP_MODE: 'preview', SHOP_HOST: '127.0.0.1', SHOP_PORT: String(port),
      SHOP_ADMIN_PASSWORD: password, SHOP_DATA: directory },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  for (const stream of [proc.stdout, proc.stderr]) stream.on('data', data => { output += data; });
  const stopped = new Promise(resolve => proc.once('exit', resolve));
  const stop = async () => { proc.kill(); await stopped; };
  for (let retry = 0; retry < 100; retry++) {
    if (proc.exitCode !== null || proc.signalCode) break;
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/api/config');
      if (response.ok && (await response.json()).mode === 'preview') return stop;
    } catch { /* Startup can take a moment. */ }
    await delay(50);
  }
  await stop();
  throw new Error('Test server could not start.\n' + output);
}

test('campus shop customer and admin lifecycle', { timeout: 45000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'campus-shop-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const port = await freePort();
  const password = randomUUID();
  const origin = 'http://127.0.0.1:' + port;
  let stop = await startServer(directory, port, password);
  t.after(async () => { if (stop) await stop(); });
  const request = async (route, { body, headers = {} } = {}) => {
    const options = { headers: { ...headers } };
    if (body !== undefined) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(origin + route, options);
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const ok = async (route, options) => {
    const response = await request(route, options);
    assert.ok(response.status >= 200 && response.status < 300,
      route + ' returned ' + response.status + ' ' + JSON.stringify(response.body));
    return response.body;
  };
  async function loginAdmin() {
    const response = await request('/api/admin/login', { body: { password } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const cookie = response.headers.get('set-cookie');
    assert.ok(cookie, 'expected admin session cookie');
    return { cookie: cookie.split(';')[0] };
  }
  const shopper = async () => {
    const { token } = await ok('/api/session', { body: {} });
    assert.ok(token);
    return { authorization: 'Bearer ' + token };
  };
  await t.test('visitor can browse, private records require a session', async () => {
    assert.ok(Array.isArray(await ok('/api/products')));
    assert.ok([401, 403].includes((await request('/api/admin/data')).status));
    assert.ok([401, 403].includes((await request('/api/orders')).status));
    assert.ok([401, 403].includes((await request('/api/admin/login', { body: { password: 'incorrect' } })).status));
  });

  let admin = await loginAdmin();
  const buyer = await shopper();
  const otherBuyer = await shopper();
  await t.test('history view distinguishes an empty account from an unauthenticated request', async () => {
    assert.deepEqual(await ok('/api/orders?view=history', { headers: buyer }), { orders: [], canManage: true });
    assert.equal((await request('/api/orders?view=history')).status, 401);
  });
  let product;
  const photo = await fs.readFile(path.join(project, 'miniprogram/assets/tee.jpg'));
  const { image } = await ok('/api/admin/upload', { headers: admin, body: { base64: photo.toString('base64') } });
  assert.match(image, /^\/uploads\//);
  assert.deepEqual(Buffer.from(await (await fetch(origin + image)).arrayBuffer()), photo);
  await t.test('publish and edit a product, team page and portfolio', async () => {
    const draft = { name: '验收短袖', price: 8900, shipping: 600, image, description: '测试专用', sizeGuide: 'M 码',
      active: false, variants: [{ color: '藏青', size: 'M', stock: 6 }] };
    product = await ok('/api/admin/products', { headers: admin, body: draft });
    assert.ok(product.id);
    assert.ok(!(await ok('/api/products')).some(item => item.id === product.id));
    product = await ok('/api/admin/products', { headers: admin, body: { ...product, active: true } });
    assert.equal((await ok('/api/products')).find(item => item.id === product.id).image, image);
    const content = { about: '测试团队', teamImage: image, banners: [{ image, alt: '衣服大图' }], works: [{ title: '测试校服', description: '成衣与工艺', images: [image] }] };
    await ok('/api/admin/content', { headers: admin, body: content });
    const saved = await ok('/api/content');
    assert.equal(saved.about, content.about);
    assert.deepEqual(saved.banners, content.banners);
    assert.equal((await request('/api/admin/content', { headers: buyer, body: { ...content, banners: [] } })).status, 401);
    assert.deepEqual(saved.works[0].images, [image]);
  });

  const orderInput = () => ({ requestId: randomUUID(), productId: product.id, color: '藏青', size: 'M',
    quantity: 2, person: '测试收件人', phone: '13800000001', address: '测试省测试市测试街道 1 号' });
  const orderAction = (id, action, headers, body = {}) => ok('/api/orders/' + id + '/' + action, { headers, body });
  const byAdmin = (id, action, body = {}) => ok('/api/admin/orders/' + id + '/' + action, { headers: admin, body });
  const stock = async () => (await ok('/api/products')).find(item => item.id === product.id).variants[0].stock;
  let order;
  await t.test('retry converges on one order, another shopper cannot access it', async () => {
    const input = orderInput();
    const attempts = await Promise.all([1, 2].map(() => ok('/api/orders', { headers: buyer, body: input })));
    order = attempts[0];
    assert.equal(attempts[1].id, order.id);
    assert.equal(order.state, '待付款');
    assert.equal(order.total, 18400);
    assert.equal(await stock(), 4);
    assert.equal((await ok('/api/orders', { headers: buyer })).length, 1);
    assert.deepEqual(await ok('/api/orders', { headers: otherBuyer }), []);
    const stranger = await request('/api/orders/' + order.id + '/sync', { headers: otherBuyer, body: {} });
    assert.ok([401, 403, 404].includes(stranger.status));
  });
  await t.test('a price edit preserves the order snapshot; payment cannot deduct stock twice', async () => {
    const stale = await request('/api/admin/products', { headers: admin, body: { ...product, price: 500 } });
    assert.equal(stale.status, 409, 'a pre-reservation revision must not overwrite reserved stock');
    const saved = (await ok('/api/admin/data', { headers: admin })).products.find(p => p.id === product.id);
    await ok('/api/admin/products', { headers: admin, body: { ...saved, price: 9900 } });
    const paid = await orderAction(order.id, 'pay', buyer);
    assert.equal(paid.mode, 'preview');
    assert.equal(paid.order.state, '已付款');
    assert.equal(paid.order.total, 18400);
    await request('/api/orders/' + order.id + '/pay', { headers: buyer, body: {} });
    assert.equal((await orderAction(order.id, 'sync', buyer)).state, '已付款');
    assert.equal(await stock(), 4);
  });
  await t.test('shipping and inquiries are visible on the appropriate side', async () => {
    const shipped = await byAdmin(order.id, 'ship', { tracking: 'SF1234567' });
    assert.equal(shipped.state, '已发货');
    assert.equal((await orderAction(order.id, 'sync', buyer)).tracking, 'SF1234567');
    const inquiry = { organization: '测试社团', person: '负责人', phone: '13800000002', quantity: 48, idea: '设计社服' };
    for (const wechatId of [undefined, null, 123, '  ', '\u200b', 'a'.repeat(65)]) {
      const result = await request('/api/inquiries', { body: { ...inquiry, wechatId } });
      assert.equal(result.status, 400);
    }
    assert.deepEqual(await ok('/api/inquiries', { body: { ...inquiry, wechatId: '  campus-contact  ' } }), { ok: true });
    assert.equal((await request('/api/inquiries')).status, 404);
    assert.equal((await request('/api/admin/data', { headers: buyer })).status, 401);
    const data = await ok('/api/admin/data', { headers: admin });
    assert.ok(data.inquiries.some(i => i.organization === '测试社团' && i.quantity === 48 && i.wechatId === 'campus-contact'));
  });
  await t.test('cancel unpaid order, refund paid order once', async () => {
    const cancelled = await ok('/api/orders', { headers: buyer, body: orderInput() });
    assert.equal((await orderAction(cancelled.id, 'cancel', buyer)).state, '已取消');
    assert.equal(await stock(), 4);
    const second = await ok('/api/orders', { headers: buyer, body: orderInput() });
    assert.equal(second.total, 20400);
    await orderAction(second.id, 'pay', buyer);
    assert.equal(await stock(), 2);
    const refunded = await byAdmin(second.id, 'refund');
    assert.equal(refunded.state, '已退款');
    const stockAfterRefund = await stock();
    assert.equal(stockAfterRefund, 4, 'refund of an unshipped order returns its reserved units');
    await request('/api/admin/orders/' + second.id + '/refund', { headers: admin, body: {} });
    assert.equal(await stock(), stockAfterRefund);
  });
  await t.test('competing orders cannot reserve the same last units', async () => {
    const inputs = [orderInput(), orderInput()].map(input => ({ ...input, quantity: 4 }));
    const outcomes = await Promise.all(inputs.map(body => request('/api/orders', { headers: buyer, body })));
    const successes = outcomes.filter(outcome => outcome.status < 300);
    assert.equal(successes.length, 1);
    assert.equal(await stock(), 0);
    await orderAction(successes[0].body.id, 'cancel', buyer);
    assert.equal(await stock(), 4);
  });
  await t.test('admin records, catalog and uploaded images survive a restart', async () => {
    await stop();
    stop = null;
    stop = await startServer(directory, port, password);
    admin = await loginAdmin();
    const data = await ok('/api/admin/data', { headers: admin });
    assert.equal(data.orders.find(i => i.id === order.id).tracking, 'SF1234567');
    assert.ok(data.inquiries.some(i => i.phone === '13800000002' && i.wechatId === 'campus-contact'));
    assert.equal(data.content.teamImage, image);
    assert.deepEqual(data.content.banners, [{ image, alt: '衣服大图' }]);
    assert.equal((await ok('/api/products')).find(i => i.id === product.id).price, 9900);
    const ownOrders = await ok('/api/orders', { headers: buyer });
    assert.equal(ownOrders.find(i => i.id === order.id).state, '已发货');
    assert.deepEqual(await ok('/api/orders', { headers: otherBuyer }), []);
    assert.deepEqual(Buffer.from(await (await fetch(origin + image)).arrayBuffer()), photo);
    await ok('/api/admin/logout', { headers: admin, body: {} });
    assert.ok([401, 403].includes((await request('/api/admin/data', { headers: admin })).status));
  });
});
