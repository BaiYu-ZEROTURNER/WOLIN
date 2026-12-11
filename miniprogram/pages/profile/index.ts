import {touchRipple, clearRipple} from '../../utils/ripple'
import {enterTab} from '../../utils/motion'

Page({
  touchRipple,
  onHide() { clearRipple(this) },
  onUnload() { clearRipple(this) },
  data: {motion: ''},
  onShow() { enterTab(this) }
})
