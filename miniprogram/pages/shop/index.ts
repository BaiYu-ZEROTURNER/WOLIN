import {enterTab} from '../../utils/motion'
import {getMode, loadCatalog, money} from '../../utils/shop'

Page({
  data: {motion: '', mode: '', products: [], loading: true, error: ''},
  onShow() { enterTab(this); this.reload() },
  onPullDownRefresh() { this.reload().finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    const generation = this.generation = (this.generation || 0) + 1
    this.setData({loading: true, error: ''})
    try {
      const [catalog, config] = await Promise.all([loadCatalog(), getMode()])
      if (generation !== this.generation) return
      const products = catalog.filter(product => product.active && product.variants.some(v => v.stock > 0))
        .map(product => {
          const variants = product.variants.filter(v => v.stock > 0)
            .map(v => ({...v, label: v.color + ' · ' + v.size}))
          return {id: product.id, name: product.name, image: product.image, price: money(product.price),
            variants, selected: 0, quantity: 1, url: '/pages/product/index?id=' + encodeURIComponent(product.id)}
        })
      this.setData({products, mode: config.mode, loading: false})
    } catch (error) {
      if (generation === this.generation) this.setData({loading: false, error: (error as Error).message})
    }
  },
  choose(event: any) {
    const i = event.currentTarget.dataset.index
    const selected = Number(event.detail.value)
    const product = this.data.products[i]
    const variant = product?.variants[selected]
    if (variant) this.setData({[`products[${i}].selected`]: selected,
      [`products[${i}].quantity`]: Math.min(product.quantity, variant.stock)})
  },
  step(event: any) {
    const {index, delta} = event.currentTarget.dataset
    const product = this.data.products[index]
    const quantity = Math.max(1, Math.min(999, product.variants[product.selected].stock, product.quantity + Number(delta)))
    this.setData({[`products[${index}].quantity`]: quantity})
  },
  buy(event: any) {
    if (this.data.mode !== 'preview' && this.data.mode !== 'live') return
    const product = this.data.products[event.currentTarget.dataset.index]
    const {color, size} = product.variants[product.selected]
    wx.navigateTo({url: '/pages/checkout/index?id=' + encodeURIComponent(product.id)
      + '&color=' + encodeURIComponent(color) + '&size=' + encodeURIComponent(size) + '&qty=' + product.quantity})
  }
})
