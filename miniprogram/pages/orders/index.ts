import {touchRipple, clearRipple} from '../../utils/ripple'
import {enterPage} from '../../utils/motion'
import {myOrders, cancelOrder, syncOrder, payOrder, money, notice, confirmation} from '../../utils/shop'

Page({
  touchRipple,
  onHide() { clearRipple(this) },
  onUnload() { clearRipple(this) },
  data: {routeMotion: '', orders: [], canManage: false, loading: true, error: '', expanded: '', actionId: ''},
  onLoad(options: any) { this.setData({expanded: options.focus || ''}) },
  onShow() { enterPage(this); this.reload() },
  onPullDownRefresh() { this.reload().finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    const generation = this.generation = (this.generation || 0) + 1
    try {
      const {orders: history, canManage} = await myOrders()
      const orders = history.map(order => ({
        ...order, displayTotal: money(order.total), displayTime: order.createdAt.slice(0,10),
        displayPhone: order.phone.replace(/^(\d{3})\d{4}/, '$1****')
      }))
      if (this.generation === generation) this.setData({orders, canManage, error: '', loading: false})
    } catch (error) { if (this.generation === generation) this.setData({error: (error as Error).message, loading: false}) }
  },
  toggle(event: any) {
    const id = event.currentTarget.dataset.id
    this.setData({expanded: this.data.expanded === id ? '' : id})
  },
  async act(event: any) {
    const {action, id} = event.currentTarget.dataset
    if (this.data.actionId) return
    this.setData({actionId: id})
    try {
      if (action === 'cancel') {
        if (!await confirmation('取消订单', '确定要取消该笔待付款订单吗？', '取消订单')) return
        await cancelOrder(id)
      } else if (action === 'sync') {
        const order = await syncOrder(id)
        wx.showToast({title: order.state, icon: 'none'})
      } else {
        const message = await payOrder(id)
        wx.showToast({title: message, icon: 'none'})
      }
    } catch (error) { notice(error as Error) }
    finally { this.setData({actionId: ''}); await this.reload() }
  }
})
