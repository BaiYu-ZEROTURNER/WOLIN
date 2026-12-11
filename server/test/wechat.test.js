'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWechat } = require('../wechat');

const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const platform = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-pay-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const env = {
    WX_APP_ID: 'wxtest', WX_MCH_ID: '1900000001', WX_APP_SECRET: 'offline',
    WX_PRIVATE_KEY_PATH: path.join(directory, 'merchant.pem'), WX_MCH_SERIAL: 'A1B2C3',
    WX_PAY_PUBLIC_KEY_PATH: path.join(directory, 'public.pem'),
    WX_PAY_PUBLIC_KEY_ID: 'PUB_KEY_ID_100001', WX_API_V3_KEY: 'A'.repeat(32),
    WX_NOTIFY_URL: 'https://shop.example/notify'
  };
  fs.writeFileSync(env.WX_PRIVATE_KEY_PATH, merchant.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  fs.writeFileSync(env.WX_PAY_PUBLIC_KEY_PATH, platform.publicKey.export({ type: 'spki', format: 'pem' }));
  const headers = (raw, stamp = Math.floor(Date.now() / 1000)) => {
    const random = 'platform-random';
    return {
      'wechatpay-serial': env.WX_PAY_PUBLIC_KEY_ID, 'wechatpay-nonce': random, 'wechatpay-timestamp': String(stamp),
      'wechatpay-signature': crypto.sign('RSA-SHA256', Buffer.from([stamp, random, raw, ''].join('\n')), platform.privateKey).toString('base64')
    };
  };
  function notify(resource, event = 'TRANSACTION.SUCCESS') {
    const iv = '123456789012';
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(env.WX_API_V3_KEY), iv);
    cipher.setAAD(Buffer.from('resource'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(resource)), cipher.final(), cipher.getAuthTag()]);
    const raw = JSON.stringify({ id: 'event-id', event_type: event, resource: {
      algorithm: 'AEAD_AES_256_GCM', associated_data: 'resource', nonce: iv, ciphertext: ciphertext.toString('base64')
    } });
    return raw;
  }
  let handler;
  t.mock.method(globalThis, 'fetch', async (source, options) => {
    const url = new URL(source);
    if (url.pathname === '/sns/jscode2session') {
      assert.equal(url.hostname, 'api.weixin.qq.com');
      return Response.json(handler(url));
    }
    assert.equal(url.hostname, 'api.mch.weixin.qq.com');
    const auth = Object.fromEntries([...options.headers.Authorization.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
    const canonical = [options.method, url.pathname + url.search, auth.timestamp, auth.nonce_str, options.body || '', ''].join('\n');
    assert.ok(crypto.verify('RSA-SHA256', Buffer.from(canonical), merchant.publicKey, Buffer.from(auth.signature, 'base64')));
    assert.equal(options.headers['Wechatpay-Serial'], env.WX_PAY_PUBLIC_KEY_ID);
    const { status = 200, json, tamper } = handler(url, options.body && JSON.parse(options.body));
    const raw = json === undefined ? '' : JSON.stringify(json);
    return new Response(status === 204 ? null : raw, { status, headers: headers(tamper ? 'modified' : raw) });
  });
  return { client: createWechat(env), env, headers, notify, onRequest: fn => { handler = fn; } };
}

test('登录、预下单请求及小程序签名按商户和微信支付密钥分别验证', async t => {
  const f = fixture(t);
  f.onRequest(url => {
    assert.equal(url.searchParams.get('js_code'), 'code');
    assert.equal(url.searchParams.get('secret'), f.env.WX_APP_SECRET);
    return { openid: 'o-user', session_key: 'server-only' };
  });
  assert.equal(await f.client.login('code'), 'o-user');
  f.onRequest((url, body) => {
    assert.equal(url.pathname, '/v3/pay/transactions/jsapi');
    assert.deepEqual(body.amount, { total: 1570, currency: 'CNY' });
    assert.equal(body.payer.openid, 'o-user');
    assert.ok(Buffer.byteLength(body.description) <= 127);
    return { json: { prepay_id: 'wx-prepay' } };
  });
  const params = await f.client.prepay({ orderNo: 'order-00001', openid: 'o-user', total: 1570, description: '校园服饰'.repeat(40) });
  const canonical = [f.env.WX_APP_ID, params.timeStamp, params.nonceStr, params.package, ''].join('\n');
  assert.equal(params.package, 'prepay_id=wx-prepay');
  assert.ok(crypto.verify('sha256', Buffer.from(canonical), merchant.publicKey, Buffer.from(params.paySign, 'base64')));
});

test('查单、关单与退款使用同一单号，验证微信应答与业务标识', async t => {
  const f = fixture(t);
  const orderNo = 'order-00001', refundNo = 'refund-00001';
  f.onRequest(url => {
    assert.equal(url.pathname, '/v3/pay/transactions/out-trade-no/' + orderNo);
    assert.equal(url.searchParams.get('mchid'), f.env.WX_MCH_ID);
    return { json: { out_trade_no: orderNo, mchid: f.env.WX_MCH_ID, appid: f.env.WX_APP_ID, trade_state: 'SUCCESS' } };
  });
  assert.equal((await f.client.queryOrder(orderNo)).trade_state, 'SUCCESS');
  f.onRequest((url, body) => {
    assert.equal(url.pathname, '/v3/pay/transactions/out-trade-no/' + orderNo + '/close');
    assert.equal(body.mchid, f.env.WX_MCH_ID);
    return { status: 204 };
  });
  await f.client.closeOrder(orderNo);
  const refund = { out_trade_no: orderNo, out_refund_no: refundNo, amount: { total: 500, refund: 500 }, status: 'PROCESSING' };
  f.onRequest((url, body) => {
    assert.equal(url.pathname, '/v3/refund/domestic/refunds');
    assert.equal(body.notify_url, f.env.WX_NOTIFY_URL);
    return { json: refund };
  });
  assert.equal((await f.client.refund({ orderNo, refundNo, total: 500 })).status, 'PROCESSING');
  f.onRequest(url => {
    assert.equal(url.pathname, '/v3/refund/domestic/refunds/' + refundNo);
    return { json: { ...refund, status: 'SUCCESS' } };
  });
  assert.equal((await f.client.queryRefund(refundNo)).status, 'SUCCESS');
  f.onRequest(() => ({ json: { ...refund, out_refund_no: 'other-refund' } }));
  await assert.rejects(f.client.queryRefund(refundNo), /单号不符/);
  f.onRequest(() => ({ status: 404, json: { code: 'ORDER_NOT_EXIST' } }));
  await assert.rejects(f.client.queryOrder(orderNo), { wechatCode: 'ORDER_NOT_EXIST' });
  f.onRequest(() => ({ status: 200, json: refund, tamper: true }));
  await assert.rejects(f.client.queryRefund(refundNo), /签名验证失败/);
});

test('通知验证原始字节、时间、公钥、GCM和商户归属', t => {
  const f = fixture(t);
  const resource = { mchid: f.env.WX_MCH_ID, appid: f.env.WX_APP_ID, out_trade_no: 'order-00001' };
  const raw = f.notify(resource);
  assert.deepEqual(f.client.parseNotification(f.headers(raw), Buffer.from(raw)).resource, resource);
  assert.throws(() => f.client.parseNotification(f.headers(raw), raw + ' '), /签名验证失败/);
  assert.throws(() => f.client.parseNotification(f.headers(raw, 1000000000), raw), /签名头无效/);
  assert.throws(() => f.client.parseNotification({ ...f.headers(raw), 'wechatpay-serial': 'unknown' }, raw), /签名头无效/);
  const altered = JSON.parse(raw);
  altered.resource.associated_data = 'different';
  const changed = JSON.stringify(altered);
  assert.throws(() => f.client.parseNotification(f.headers(changed), changed), /解密失败/);
  const other = f.notify({ ...resource, mchid: 'other' });
  assert.throws(() => f.client.parseNotification(f.headers(other), other), /商户不匹配/);
  const refund = f.notify({ mchid: f.env.WX_MCH_ID, refund_status: 'SUCCESS' }, 'REFUND.SUCCESS');
  assert.equal(f.client.parseNotification(f.headers(refund), refund).eventType, 'REFUND.SUCCESS');
});
