'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ShopStore } = require('../store');
const Checkout = require('../checkout');

function fixture(t) {
  const store = new ShopStore(':memory:', 'preview');
  t.after(() => store.db.close());
  const user = 'openid-campus-buyer';
  const order = store.createOrder(user, {
    requestId: 'first-order', productId: 'sweatshirt', color: '深蓝', size: 'M',
    quantity: 1, person: '演示', phone: '13000000000', address: '校园收发室'
  });
  const stock = () => store.product('sweatshirt').variants.find(v => v.size === 'M').stock;
  const payment = {
    out_trade_no: order.id, transaction_id: 'wx-txn', trade_state: 'SUCCESS',
    amount: { total: order.total, payer_total: order.total - 100, currency: 'CNY' },
    payer: { openid: user }
  };
  // Cryptographic parsing is exercised by wechat.test.js. This fixture starts after verification.
  const provider = { parseNotification: (_, value) => value };
  const checkout = new Checkout(store, provider);
  const notify = (eventType, resource) => checkout.notification({}, { eventType, resource });
  return { store, user, order, payment, provider, checkout, notify, stock };
}

test('优惠券支付和重复支付通知在买家退出后仍能入账，库存只预留一次', async t => {
  const f = fixture(t);
  const reserved = f.stock();
  const message = () => f.notify('TRANSACTION.SUCCESS', f.payment);
  await Promise.all([message(), message(), message()]);
  assert.equal(f.store.order(f.order.id).state, '已付款');
  assert.equal(f.stock(), reserved);
  await assert.rejects(f.notify('TRANSACTION.SUCCESS', { ...f.payment, payer: { openid: 'other' } }));
  await assert.rejects(f.notify('TRANSACTION.SUCCESS', { ...f.payment, amount: { ...f.payment.amount, total: 0 } }));
});

test('关单时若微信已经收款，二次查单入账，迟到的支付通知幂等', async t => {
  const f = fixture(t);
  const reserved = f.stock();
  let queries = 0;
  const order = f.store.writeOrder({ ...f.order, paymentStarted: true });
  f.provider.queryOrder = async () => ++queries === 1 ? { ...f.payment, trade_state: 'NOTPAY' } : f.payment;
  f.provider.closeOrder = async () => { throw Object.assign(new Error('paid'), { wechatCode: 'ORDERPAID' }); };
  const cancelled = await f.checkout.exclusive(order.id, () => f.checkout.cancel(order));
  assert.equal(cancelled.state, '已付款');
  await f.notify('TRANSACTION.SUCCESS', f.payment);
  assert.equal(f.stock(), reserved);
});

test('退款受理后断网，重试沿用原退款单并核准成功，迟到通知不重复回补库存', async t => {
  const f = fixture(t);
  const reserved = f.stock();
  await f.notify('TRANSACTION.SUCCESS', f.payment);
  let accepted;
  let submitCount = 0;
  f.provider.queryRefund = async id => {
    if (!accepted) throw Object.assign(new Error('missing'), { wechatCode: 'RESOURCE_NOT_EXISTS' });
    assert.equal(id, accepted.out_refund_no);
    return accepted;
  };
  f.provider.refund = async info => {
    submitCount++;
    accepted = {
      status: 'SUCCESS', out_trade_no: info.orderNo, out_refund_no: info.refundNo,
      amount: { total: info.total, refund: info.amount }
    };
    throw new Error('connection lost after remote acceptance');
  };
  const key = f.order.id;
  await assert.rejects(f.checkout.refund(f.store.order(key)));
  const result = await f.checkout.refund(f.store.order(key));
  assert.equal(result.state, '已退款');
  await f.notify('REFUND.SUCCESS', { ...accepted, refund_status: 'SUCCESS' });
  assert.equal(submitCount, 1);
  assert.equal(f.stock(), reserved + 1);
});

test('预下单结果不明时保留库存，支付确认可缺省人民币币种字段', async t => {
  const f = fixture(t);
  const reserved = f.stock();
  const row = f.store.writeOrder({ ...f.order, paymentStarted: true });
  const missing = async () => { throw Object.assign(new Error('missing'), { wechatCode: 'ORDER_NOT_EXIST' }); };
  f.provider.queryOrder = missing;
  f.provider.closeOrder = missing;
  await assert.rejects(f.checkout.cancel(row), { status: 409 });
  assert.equal(f.store.order(row.id).state, '待付款');
  assert.equal(f.stock(), reserved);
  const amount = { total: row.total, payer_total: row.total - 10 };
  await f.notify('TRANSACTION.SUCCESS', { ...f.payment, amount });
  assert.equal(f.store.order(row.id).state, '已付款');
});

test('退款异常保留可核对状态，同一退款号收到成功通知后才回补库存', async t => {
  const f = fixture(t);
  await f.notify('TRANSACTION.SUCCESS', f.payment);
  const reserved = f.stock();
  const row = f.store.updateOrder(f.order.id, '退款中');
  const identity = { out_trade_no: row.id, out_refund_no: row.refundNo, amount: { total: row.total, refund: row.total } };
  await f.notify('REFUND.ABNORMAL', { ...identity, refund_status: 'ABNORMAL' });
  assert.equal(f.store.order(row.id).refundStatus, 'ABNORMAL');
  assert.equal(f.store.order(row.id).state, '退款中');
  assert.equal(f.stock(), reserved);
  await f.notify('REFUND.SUCCESS', { ...identity, refund_status: 'SUCCESS' });
  assert.equal(f.store.order(row.id).state, '已退款');
  assert.equal(f.stock(), reserved + 1);
});
