'use strict';
const { reject } = require('./store');

const missingAtWechat = error => ['ORDER_NOT_EXIST', 'RESOURCE_NOT_EXISTS', 'RESOURCE_NOT_EXIST', 'REFUND_NOT_EXIST'].includes(error.wechatCode);
class Checkout {
  constructor(store, wechat) {
    this.store = store;
    this.wechat = wechat;
    this.queues = new Map();
    this.nextRetry = new Map();
  }
  // Serialize live network operations for an order; SQL inventory changes are atomic.
  async exclusive(key, fn) {
    const previous = this.queues.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(fn);
    this.queues.set(key, current);
    try { return await current; }
    finally { if (this.queues.get(key) === current) this.queues.delete(key); }
  }
  applyPayment(row, result) {
    if (result.out_trade_no !== row.id) reject(409, '微信订单号不匹配');
    if (result.trade_state === 'SUCCESS') {
      if (result.amount?.total !== row.total || (result.amount?.currency != null && result.amount.currency !== 'CNY') ||
          result.payer?.openid !== this.store.orderOwner(row.id) || !result.transaction_id) reject(409, '微信付款信息核对失败');
      if (row.state === '已取消') {
        console.error('已取消订单收到微信成功付款，请核对', row.id);
        row.paymentException = '订单已取消后收到付款，请在微信商户平台核对并处理';
        this.store.writeOrder(row);
        reject(503, '微信支付状态待人工核对');
      }
      if (row.state === '待付款') return this.store.updateOrder(row.id, '已付款');
    }
    if (['CLOSED', 'REVOKED'].includes(result.trade_state) && row.state === '待付款') return this.store.updateOrder(row.id, '已取消');
    return row;
  }
  applyRefund(row, result) {
    if (row.closedRefundNos?.includes(result.out_refund_no) && result.out_trade_no === row.id) return row;
    if (row.refundNo !== result.out_refund_no || row.id !== result.out_trade_no ||
        result.amount?.refund !== row.total || result.amount?.total !== row.total) reject(409, '微信退款信息核对失败');
    const status = result.refund_status || result.status;
    if (row.state === '退款中' && status && row.refundStatus !== status) {
      row.refundStatus = status;
      this.store.writeOrder(row);
    }
    if (status === 'SUCCESS' && row.state === '退款中') return this.store.updateOrder(row.id, '已退款');
    if (status === 'CLOSED' && row.state === '退款中') return this.store.updateOrder(row.id, '退款失败');
    return row;
  }
  async reconcile(row) {
    if (!this.wechat) return row;
    if (row.state === '退款中') {
      try { return this.applyRefund(row, await this.wechat.queryRefund(row.refundNo)); }
      catch (error) { if (!missingAtWechat(error)) throw error; }
    }
    if (row.state === '待付款' && row.paymentStarted) {
      try { return this.applyPayment(row, await this.wechat.queryOrder(row.id)); }
      catch (error) { if (!missingAtWechat(error)) throw error; }
    }
    return row;
  }
  async cancel(row) {
    if (row.state === '已取消') return row;
    if (row.state !== '待付款') reject(409, '仅待付款订单可取消');
    if (this.wechat && row.paymentStarted) {
      row = await this.reconcile(row);
      if (row.state !== '待付款') return row;
      try { await this.wechat.closeOrder(row.id); }
      catch (error) {
        if (missingAtWechat(error)) {
          // The prepay request may still be in flight after a network timeout.
          if (Date.now() < Date.parse(row.expiresAt) + 60000) reject(409, '支付结果核对中，请稍后刷新订单');
        } else {
          const updated = await this.reconcile(row);
          if (updated.state !== '待付款') return updated;
          throw error;
        }
      }
    }
    return this.store.updateOrder(row.id, '已取消');
  }
  async sync(row) {
    if (row.state === '待付款' && Date.parse(row.expiresAt) <= Date.now()) return this.cancel(row);
    return this.reconcile(row);
  }
  async pay(row, owner) {
    row = await this.sync(row);
    if (row.state !== '待付款') {
      if (['已付款','已发货'].includes(row.state)) return { mode: this.wechat ? 'live' : 'preview', order: row };
      reject(409, '订单已关闭，请重新下单');
    }
    if (!this.wechat) return { mode: 'preview', order: this.store.updateOrder(row.id, '已付款') };
    if (!row.paymentStarted) {
      row.paymentStarted = true;
      this.store.writeOrder(row);
    }
    const params = await this.wechat.prepay({ orderNo: row.id, openid: owner, description: row.name, total: row.total, expiresAt: row.expiresAt });
    return { mode: 'live', params };
  }
  async refund(row) {
    if (row.state === '已退款') return row;
    if (row.state !== '退款中') row = this.store.updateOrder(row.id, '退款中');
    if (!this.wechat) return this.store.updateOrder(row.id, '已退款');
    // Retrying after a transport timeout always uses the same refund number.
    try { return this.applyRefund(row, await this.wechat.queryRefund(row.refundNo)); }
    catch (error) { if (!missingAtWechat(error)) throw error; }
    return this.applyRefund(row, await this.wechat.refund({
      orderNo: row.id, refundNo: row.refundNo, total: row.total, amount: row.total, reason: '管理员全额退款'
    }));
  }
  async notification(headers, raw) {
    if (!this.wechat) reject(404, '接口未启用');
    const { eventType, resource } = this.wechat.parseNotification(headers, raw);
    if (!['TRANSACTION.SUCCESS', 'REFUND.SUCCESS', 'REFUND.CLOSED', 'REFUND.ABNORMAL'].includes(eventType)) return;
    return this.exclusive(resource.out_trade_no, () => {
      const row = this.store.order(resource.out_trade_no);
      if (eventType === 'TRANSACTION.SUCCESS') this.applyPayment(row, resource);
      else this.applyRefund(row, resource);
    });
  }
  async expire() {
    const now = Date.now();
    for (const [id, time] of this.nextRetry) if (time <= now) this.nextRetry.delete(id);
    const candidates = this.store.db.prepare(`SELECT id FROM orders WHERE
      (json_extract(data,'$.state')='待付款' AND json_extract(data,'$.expiresAt')<=?)
      OR json_extract(data,'$.state')='退款中' ORDER BY rowid`).all(new Date(now).toISOString());
    const keys = candidates.filter(row => !this.nextRetry.has(row.id)).slice(0, 100);
    for (const { id } of keys) {
      try {
        await this.exclusive(id, async () => {
          const row = this.store.order(id);
          if (row.state === '退款中') {
            const updated = await this.refund(row);
            if (updated.state === '退款中') this.nextRetry.set(id, Date.now() + 300000);
          } else if (row.state === '待付款') await this.sync(row);
        });
      } catch (error) {
        this.nextRetry.set(id, Date.now() + 60000);
        console.error('订单核对失败', id, error.message);
      }
    }
  }
}
module.exports = Checkout;
