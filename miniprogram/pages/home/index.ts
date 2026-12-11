import {touchRipple, clearRipple} from '../../utils/ripple'
import {loadSite} from '../../utils/shop'
import {enterTab} from '../../utils/motion'

type Banner = {image: string; alt: string; key: string}
let latestBanners: Banner[] = require('../../utils/preview-content.js').banners.map(
  (banner: {image: string; alt: string}, index: number) => ({...banner, key: 'banner-' + index})
)

Page({
  touchRipple,
  onUnload() { clearRipple(this) },
  data: {motion: '', banners: latestBanners, bannerIndex: 0, visible: false, reduceMotion: false, error: ''},
  onShow() {
    enterTab(this)
    this.setData({visible: true})
    this.readMotionPreference()
    this.reload()
  },
  onReady() { this.readMotionPreference() },
  onHide() { clearRipple(this); this.setData({visible: false}) },
  readMotionPreference() {
    if (!wx.createSelectorQuery) return
    wx.nextTick(() => wx.createSelectorQuery().in(this).select('.motion-probe')
      .fields({computedStyle: ['opacity']}, (node: any) => {
        if (node) this.setData({reduceMotion: Number(node.opacity) === 1})
      }).exec())
  },
  slide(event: any) { this.setData({bannerIndex: event.detail.current}) },
  onPullDownRefresh() { this.reload().finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    if (latestBanners.length && !this.data.banners.length) this.setData({banners: latestBanners})
    const generation = this.bannerRequest = (this.bannerRequest || 0) + 1
    try {
      const {banners} = await loadSite()
      if (generation !== this.bannerRequest) return
      latestBanners = banners
      this.setData({banners, error: '', bannerIndex: Math.max(0, Math.min(this.data.bannerIndex, banners.length - 1))})
    } catch (error) {
      if (generation === this.bannerRequest) this.setData({error: (error as Error).message})
    }
  },
  onShareAppMessage() { return {title: '沃林向远', path: '/pages/home/index'} }
})
