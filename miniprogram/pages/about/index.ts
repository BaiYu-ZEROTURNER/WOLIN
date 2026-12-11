import {touchRipple, clearRipple} from '../../utils/ripple'
Page({
  touchRipple,
  onHide() { clearRipple(this) },
  onUnload() { clearRipple(this) },
  onLoad() { this.openCulture() },
  openCulture() {
    wx.redirectTo({
      url: '/pages/culture/index',
      fail: () => wx.reLaunch({url: '/pages/culture/index'})
    })
  }
})
