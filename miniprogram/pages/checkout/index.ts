import {touchRipple, clearRipple} from '../../utils/ripple'
import {enterPage} from '../../utils/motion'
import {createOrder, loadCatalog, money, notice, payOrder, getMode} from '../../utils/shop'

function decode(value: string) {
  try { return decodeURIComponent(value || '') } catch { return '' }
}
Page({
  touchRipple,
  onHide() { clearRipple(this) },
  onUnload() { clearRipple(this) },
  data: {routeMotion: '', item: null, ready: false, busy: false, preview: false, error: ''},
  onShow() { enterPage(this) },
  onLoad(options: any) {
    this.selection = {productId: options.id, color: decode(options.color), size: decode(options.size), quantity: Number(options.qty)}
    this.reload()
  },
  async reload() {
    try {
      const [products, config] = await Promise.all([loadCatalog(), getMode()])
      if (config.mode === 'web') throw new Error('商城暂未开放支付')
      const {productId, color, size, quantity} = this.selection
      const product = products.find(p => p.id === productId)
      const variant = product?.variants.find(v => v.color === color && v.size === size)
      if (!product || !variant || !Number.isInteger(quantity) || quantity <= 0 || quantity > variant.stock) throw new Error('该规格库存已变化，请返回商品页重新选择')
      this.expectedTotal = product.price * quantity + product.shipping
      this.setData({ready: true, error: '', preview: config.mode === 'preview', item: {name: product.name, image: product.image, color, size, quantity},
        subtotal: money(product.price * quantity), shipping: money(product.shipping), total: money(product.price * quantity + product.shipping)})
    } catch (error) { this.setData({error: (error as Error).message, ready: false}) }
  },
  async submit(event: any) {
    if (this.data.busy || !this.data.ready) return
    const fields = event.detail.value
    const person = fields.person.trim(), phone = fields.phone.trim(), address = fields.address.trim()
    if (!person || !/^1\d{10}$/.test(phone) || !address) return notice(new Error('请填写收件人、11 位手机号和详细地址'))
    this.setData({busy: true})
    const payload = {...this.selection, person, phone, address, expectedTotal: this.expectedTotal}
    const signature = JSON.stringify(payload)
    if (this.signature !== signature) {
      this.signature = signature
      this.requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2)
    }
    try {
      const order = await createOrder({...payload, requestId: this.requestId})
      let message = order.state
      if (order.state === '待付款') {
        try { message = await payOrder(order.id) } catch (error) { message = (error as Error).message }
      }
      wx.redirectTo({url: '/pages/orders/index?focus=' + encodeURIComponent(order.id),
        success: () => wx.showToast({title: message, icon: 'none', duration: 2500})})
    } catch (error) {
      if ((error as any).status === 409) await this.reload()
      notice(error as Error)
    }
    finally { this.setData({busy: false}) }
  }
})
