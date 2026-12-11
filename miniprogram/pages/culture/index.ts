import {touchRipple, clearRipple} from '../../utils/ripple'
import {loadSite} from '../../utils/shop'

import {enterTab} from '../../utils/motion'

const bundled = require('../../utils/preview-content.js')
const initialCulture = {
  ...bundled.culture,
  values: bundled.culture.values.map((value: {title: string; body: string}, index: number) => ({
    ...value, key: 'value-' + index
  }))
}

Page({
  touchRipple,
  onHide() { clearRipple(this) },
  onUnload() { this.observer?.disconnect(); clearRipple(this) },
  data: {rootEntry: false, motion: '', culture: initialCulture, aboutParagraphs: bundled.about.split(/\n+/), seen: {}, teamImage: '', error: ''},
  onShow() { enterTab(this) },
  onLoad() {
    this.setData({rootEntry: getCurrentPages().length === 1})
    this.reload()
  },
  onReady() {
    this.observer = this.createIntersectionObserver({observeAll: true})
    this.observer.relativeToViewport().observe('.chapter', (entry: any) => {
      if (entry.intersectionRatio > 0 && !this.data.seen[entry.id]) {
        this.setData({['seen.' + entry.id]: true})
      }
    })
  },
  async reload() {
    try {
      const {culture, about, teamImage} = await loadSite()
      this.setData({culture, aboutParagraphs: about.split(/\n+/).filter(Boolean), teamImage, error: ''})
    } catch (error) {
      this.setData({error: (error as Error).message})
    }
  },
  onShareAppMessage() {
    return {title: this.data.culture?.title || '团队文化', path: '/pages/culture/index'}
  }
})
