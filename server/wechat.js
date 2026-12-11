'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

const payOrigin = 'https://api.mch.weixin.qq.com';
const loginEndpoint = 'https://api.weixin.qq.com/sns/jscode2session';
const signatureScheme = 'WECHATPAY2-SHA256-RSA2048';
const nonce = () => crypto.randomBytes(16).toString('hex');
const seconds = () => Math.floor(Date.now() / 1000);

function fault(status, message, wechatCode) {
  return Object.assign(new Error(message), { status, wechatCode });
}

function getHeader(headers, name) {
  if (typeof headers?.get === 'function') return headers.get(name) || '';
  return headers?.[name.toLowerCase()] || '';
}

function notificationURL(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hash || url.search || url.username || url.password) {
    throw new Error('微信通知地址须为完整 HTTPS 路径');
  }
  return url.href;
}

function resourcePath(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_|*-]{6,32}$/.test(value)) {
    throw fault(400, '商户单号格式无效');
  }
  return encodeURIComponent(value);
}

function positiveFen(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2147483647) {
    throw fault(400, '微信支付金额超出范围');
  }
  return value;
}

function merchantText(value, byteLimit) {
  let result = '';
  let bytes = 0;
  for (const char of String(value || '').trim()) {
    bytes += Buffer.byteLength(char);
    if (bytes > byteLimit) break;
    result += char;
  }
  return result;
}

function parseJSON(value) {
  try { return JSON.parse(value); }
  catch { throw fault(502, '微信接口返回格式异常'); }
}

async function send(url, options) {
  try {
    const response = await fetch(url, {
      ...options, signal: AbortSignal.timeout(12000), redirect: 'error'
    });
    return { response, raw: Buffer.from(await response.arrayBuffer()) };
  } catch {
    throw fault(502, '微信服务连接失败，请稍后查询处理结果');
  }
}

async function loginWechat(code, env = process.env) {
  if (typeof code !== 'string' || !code.trim() || code.length > 256) throw fault(400, '微信登录凭证无效');
  if (!env.WX_APP_ID || !env.WX_APP_SECRET) throw fault(503, '小程序登录尚未配置，请联系管理员');
  const url = new URL(loginEndpoint);
  url.search = new URLSearchParams({ appid: env.WX_APP_ID, secret: env.WX_APP_SECRET, js_code: code, grant_type: 'authorization_code' }).toString();
  const { response, raw } = await send(url, { method: 'GET' });
  if (!response.ok) throw fault(502, '微信登录服务暂时不可用');
  const result = parseJSON(raw);
  if (result.errcode || typeof result.openid !== 'string' || !result.openid) {
    throw fault(result.errcode === 40029 || result.errcode === 40163 ? 401 : 502, '微信登录失败，请重新登录', result.errcode);
  }
  return result.openid;
}

// Keep the signing keys and the code2Session secret on the server.
function createWechat(env = process.env) {
  for (const name of [
    'WX_APP_ID', 'WX_APP_SECRET', 'WX_MCH_ID', 'WX_MCH_SERIAL', 'WX_PRIVATE_KEY_PATH',
    'WX_PAY_PUBLIC_KEY_ID', 'WX_PAY_PUBLIC_KEY_PATH', 'WX_API_V3_KEY', 'WX_NOTIFY_URL'
  ]) {
    if (!env[name]) throw new Error('缺少微信配置 ' + name);
  }
  const appId = env.WX_APP_ID;
  const mchId = env.WX_MCH_ID;
  const publicKeyId = env.WX_PAY_PUBLIC_KEY_ID;
  const privateKey = crypto.createPrivateKey(fs.readFileSync(env.WX_PRIVATE_KEY_PATH));
  const publicKey = crypto.createPublicKey(fs.readFileSync(env.WX_PAY_PUBLIC_KEY_PATH));
  const aesKey = Buffer.from(env.WX_API_V3_KEY);
  if (aesKey.length !== 32 || !/^PUB_KEY_ID_\d+$/.test(publicKeyId)) {
    throw new Error('微信支付公钥 ID 或 APIv3 密钥格式错误');
  }
  if (!/^\d+$/.test(mchId) || !/^[a-f0-9]+$/i.test(env.WX_MCH_SERIAL)) {
    throw new Error('微信商户号或商户 API 证书序列号格式错误');
  }
  const notifyUrl = notificationURL(env.WX_NOTIFY_URL);
  const refundNotifyUrl = notificationURL(env.WX_REFUND_NOTIFY_URL || notifyUrl);

  const sign = message => crypto.sign('RSA-SHA256', Buffer.from(message), privateKey).toString('base64');

  function verify(headers, raw, failureStatus) {
    const stamp = getHeader(headers, 'Wechatpay-Timestamp');
    const random = getHeader(headers, 'Wechatpay-Nonce');
    const signature = getHeader(headers, 'Wechatpay-Signature');
    const serial = getHeader(headers, 'Wechatpay-Serial');
    if (serial !== publicKeyId || !/^\d{10,11}$/.test(stamp) ||
        Math.abs(seconds() - Number(stamp)) > 300 || !random || !signature) {
      throw fault(failureStatus, '微信支付签名头无效');
    }
    const message = Buffer.concat([Buffer.from(stamp + '\n' + random + '\n'), raw, Buffer.from('\n')]);
    if (!crypto.verify('RSA-SHA256', message, publicKey, Buffer.from(signature, 'base64'))) {
      throw fault(failureStatus, '微信支付签名验证失败');
    }
  }

  async function api(method, path, data) {
    const body = data === undefined ? '' : JSON.stringify(data);
    const timestamp = String(seconds());
    const nonceStr = nonce();
    const signature = sign([method, path, timestamp, nonceStr, body, ''].join('\n'));
    const authorization = signatureScheme + ' ' + [
      'mchid="' + mchId + '"', 'nonce_str="' + nonceStr + '"', 'timestamp="' + timestamp + '"',
      'serial_no="' + env.WX_MCH_SERIAL + '"', 'signature="' + signature + '"'
    ].join(',');
    const { response, raw } = await send(payOrigin + path, {
      method, headers: {
        Accept: 'application/json', 'Content-Type': 'application/json',
        Authorization: authorization, 'Wechatpay-Serial': publicKeyId, 'User-Agent': 'campus-shop'
      },
      body: data === undefined ? undefined : body
    });
    verify(response.headers, raw, 502);
    const json = raw.length ? parseJSON(raw) : {};
    if (!response.ok) throw fault(502, '微信支付请求失败，请核对订单状态', json.code);
    return json;
  }

  async function prepay({ orderNo, openid, description, total, expiresAt }) {
    resourcePath(orderNo);
    const payload = {
      appid: appId, mchid: mchId, description: merchantText(description, 127) || '校园服饰订单',
      out_trade_no: orderNo, notify_url: notifyUrl,
      amount: { total: positiveFen(total), currency: 'CNY' }, payer: { openid }
    };
    if (expiresAt) payload.time_expire = new Date(expiresAt).toISOString().replace(/\.\d{3}Z$/, '+00:00');
    const result = await api('POST', '/v3/pay/transactions/jsapi', payload);
    if (typeof result.prepay_id !== 'string' || !result.prepay_id) throw fault(502, '微信预支付凭证缺失');
    const timeStamp = String(seconds());
    const nonceStr = nonce();
    const pkg = 'prepay_id=' + result.prepay_id;
    const paySign = sign([appId, timeStamp, nonceStr, pkg, ''].join('\n'));
    return { timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign };
  }

  async function queryOrder(orderNo) {
    const path = '/v3/pay/transactions/out-trade-no/' + resourcePath(orderNo);
    const result = await api('GET', path + '?mchid=' + mchId);
    if (result.appid !== appId || result.mchid !== mchId || result.out_trade_no !== orderNo) {
      throw fault(502, '微信查单信息与当前商户订单不符');
    }
    return result;
  }

  function closeOrder(orderNo) {
    return api('POST', '/v3/pay/transactions/out-trade-no/' + resourcePath(orderNo) + '/close', { mchid: mchId });
  }

  async function refund({ orderNo, refundNo, total, amount = total, reason }) {
    resourcePath(orderNo);
    resourcePath(refundNo);
    if (positiveFen(amount) > positiveFen(total)) throw fault(400, '退款金额超出订单金额');
    const payload = {
      out_trade_no: orderNo, out_refund_no: refundNo, notify_url: refundNotifyUrl,
      amount: { total, refund: amount, currency: 'CNY' }
    };
    if (reason) payload.reason = merchantText(reason, 80);
    const result = await api('POST', '/v3/refund/domestic/refunds', payload);
    if (result.out_trade_no !== orderNo || result.out_refund_no !== refundNo ||
        result.amount?.total !== total || result.amount?.refund !== amount) throw fault(502, '微信退款信息与申请不符');
    return result;
  }

  async function queryRefund(refundNo) {
    const result = await api('GET', '/v3/refund/domestic/refunds/' + resourcePath(refundNo));
    if (result.out_refund_no !== refundNo) throw fault(502, '微信退款单号不符');
    return result;
  }

  function parseNotification(headers, rawBody) {
    const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody);
    verify(headers, raw, 401);
    const envelope = parseJSON(raw);
    const encrypted = envelope.resource;
    if (!envelope.id || encrypted?.algorithm !== 'AEAD_AES_256_GCM') throw fault(400, '微信通知格式无效');
    let resource;
    try {
      const ciphertext = Buffer.from(encrypted.ciphertext, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(encrypted.nonce), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(encrypted.associated_data || ''));
      decipher.setAuthTag(ciphertext.subarray(-16));
      resource = JSON.parse(Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]));
    } catch {
      throw fault(400, '微信通知解密失败');
    }
    if (resource?.mchid !== mchId || (envelope.event_type === 'TRANSACTION.SUCCESS' && resource.appid !== appId)) {
      throw fault(400, '微信通知商户不匹配');
    }
    return { id: envelope.id, eventType: envelope.event_type, resource };
  }

  return { login: code => loginWechat(code, env), prepay, queryOrder, closeOrder, refund, queryRefund, parseNotification };
}

module.exports = { createWechat, loginWechat };
