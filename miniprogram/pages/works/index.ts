import {touchRipple, clearRipple} from '../../utils/ripple'
import {enterPage} from '../../utils/motion'
import {loadSite} from '../../utils/shop'
const sampleWorks = require('../../utils/preview-content.js').works.map(
  (work: {title: string; description: string; images: string[]}, index: number) => ({...work, key: 'sample-' + index})
)
Page({
  touchRipple,
  onHide() { clearRipple(this) },
  onUnload() { clearRipple(this) },
  data: {routeMotion: '', works: sampleWorks, expanded: -1, error: ''},
  onShow() { enterPage(this) },
  onLoad() { this.reload() },
  async reload() {
    try { const site = await loadSite(); this.setData({works: site.works.length ? site.works : sampleWorks, error: ''}) }
    catch (error) { this.setData({error: (error as Error).message}) }
  },
  toggle(event: any) { const index = Number(event.currentTarget.dataset.index); this.setData({expanded: this.data.expanded === index ? -1 : index}) },
  preview(event: any) {
    const urls = this.data.works[Number(event.currentTarget.dataset.work)].images
    wx.previewImage({urls, current: urls[Number(event.currentTarget.dataset.photo)]})
  }
})
