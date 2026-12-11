import {touchRipple, clearRipple} from '../../utils/ripple'
import {enterPage} from '../../utils/motion'
import {cachedCatalog, getMode, loadCatalog, money, Product} from '../../utils/shop'

Page({
  touchRipple,
  onHide() { clearRipple(this) },
  onUnload() { clearRipple(this) },
  data: {routeMotion: '', product: null, colors: [], sizes: [], color: '', size: '', stock: 0, quantity: 1, price: '', error: '', ready: false, mode: ''},
  onShow() { enterPage(this) },
  onLoad(options: any) { this.productId = options.id; this.reload() },
  async reload() {
    const warm = cachedCatalog().find(row => row.id === this.productId)
    if (warm) this.display(warm)
    try {
      const [catalog, config] = await Promise.all([loadCatalog(), getMode()])
      const product = catalog.find(row => row.id === this.productId)
      if (!product) throw new Error('该商品已下架')
      this.display(product)
      this.setData({ready: true, mode: config.mode, error: ''})
    } catch (error) { this.setData({ready: false, error: (error as Error).message}) }
  },
  display(product: Product) {
    const previous = product.variants.find(v => v.color === this.data.color && v.size === this.data.size && v.stock > 0)
    const chosen = previous || product.variants.find(v => v.stock > 0) || product.variants[0]
    const colors = Array.from(new Set(product.variants.map(v => v.color)))
    this.setData({product, price: money(product.price), colors, shipping: money(product.shipping)})
    this.select(chosen?.color || '', chosen?.size || '')
  },
  select(color: string, size: string) {
    const sizes = this.data.product.variants.filter((v: any) => v.color === color)
    const variant = sizes.find((v: any) => v.size === size) || sizes.find((v: any) => v.stock > 0) || sizes[0]
    const stock = variant?.stock || 0
    this.setData({color, sizes, size: variant?.size || '', stock, quantity: Math.max(1, Math.min(stock, this.data.quantity, 999))})
  },
  chooseColor(event: any) { this.select(event.currentTarget.dataset.color, '') },
  chooseSize(event: any) {
    const size = event.currentTarget.dataset.size
    if (this.data.sizes.some((v: any) => v.size === size && v.stock > 0)) this.select(this.data.color, size)
  },
  step(event: any) { this.setData({quantity: Math.min(this.data.stock, 999, Math.max(1, this.data.quantity + Number(event.currentTarget.dataset.step)))}) },
  guide() { wx.showModal({title: '尺码表', content: this.data.product.sizeGuide || '暂无尺码说明', showCancel: false}) },
  buy() {
    if (!this.data.ready || this.data.mode === 'web' || !this.data.stock) return
    const {product, color, size, quantity} = this.data
    wx.navigateTo({url: '/pages/checkout/index?id=' + encodeURIComponent(product.id) + '&color=' + encodeURIComponent(color) + '&size=' + encodeURIComponent(size) + '&qty=' + quantity})
  },
  onShareAppMessage() { return { title: this.data.product?.name || '校园服饰', path: '/pages/product/index?id=' + this.productId } }
})
