import {touchRipple, clearRipple} from '../../utils/ripple'
import {submitInquiry, notice} from '../../utils/shop'
import {enterTab} from '../../utils/motion'
Page({
  touchRipple,
  onUnload() { clearRipple(this) },
  data: {motion: '', activeField: '', busy: false, done: false},
  onHide() { clearRipple(this); this.resetOnReturn = this.data.done },
  onShow() {
    enterTab(this)
    if (this.resetOnReturn) this.startNew()
  },
  focusField(event: any) {
    this.setData({activeField: event.currentTarget.id.slice(6)})
  },
  blurField(event: any) {
    if (event.currentTarget.id === 'field-' + this.data.activeField) this.setData({activeField: ''})
  },
  startNew() {
    this.resetOnReturn = false
    this.setData({done: false, activeField: ''})
  },
  onShareAppMessage() { return {title: '团队定制', path: '/pages/custom/index'} },
  async submit(event: any) {
    if (this.data.busy || this.data.done) return
    const input = event.detail.value
    const data = {organization: input.organization.trim(), person: input.person.trim(), phone: input.phone.trim(), wechatId: (input.wechatId || '').trim(), quantity: Number(input.quantity), idea: input.idea.trim()}
    if (!data.wechatId || data.wechatId.length > 64) return notice(new Error('请填写微信号，最多 64 个字符'))
    if (!data.organization || !data.person || !/^[+\d][\d ()-]{5,29}$/.test(data.phone) || !Number.isInteger(data.quantity) || data.quantity < 1 || data.quantity > 100000 || !data.idea) {
      return notice(new Error('请填写组织、联系人、有效联系电话、预计件数和定制想法'))
    }
    this.setData({busy: true})
    try { await submitInquiry(data); this.setData({done: true}); wx.pageScrollTo({scrollTop: 0, duration: 0}) }
    catch (error) { notice(error as Error) }
    finally { this.setData({busy: false}) }
  }
})
