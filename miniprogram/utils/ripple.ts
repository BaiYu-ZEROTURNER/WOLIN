type Wave = {mask: string; disc: string; phase: string; light: boolean}
type RipplePage = {
  data: {reduceMotion?: boolean; wave?: Wave|null}
  waveSerial?: number
  waveTimer?: ReturnType<typeof setTimeout>
  setData: (change: {wave: Wave|null}) => void
}

// A single clipped overlay per page keeps feedback lightweight on large product lists.
export function touchRipple(this: RipplePage, event: any) {
  const target = event.currentTarget
  const touch = event.touches?.[0]
  if (!target?.id || !touch || target.dataset?.off || this.data.reduceMotion === true) return
  const page = this
  const serial = this.waveSerial = (this.waveSerial || 0) + 1
  const {clientX, clientY} = touch
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return
  wx.createSelectorQuery().in(this).select('#' + target.id).boundingClientRect((rect: any) => {
    if (!rect || !rect.width || !rect.height || page.waveSerial !== serial) return
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left))
    const y = Math.max(0, Math.min(rect.height, clientY - rect.top))
    const radius = Math.ceil(Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y)))
    const wave = {
      mask: 'left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px',
      disc: 'left:' + (x-radius) + 'px;top:' + (y-radius) + 'px;width:' + 2*radius + 'px;height:' + 2*radius + 'px',
      phase: page.data.wave?.phase === 'wave-a' ? 'wave-b' : 'wave-a', light: target.dataset?.light === true || target.dataset?.light === 'yes'
    }
    clearTimeout(page.waveTimer)
    page.setData({wave})
    page.waveTimer = setTimeout(() => {
      if (page.data.wave?.phase === wave.phase && page.waveSerial === serial) page.setData({wave: null})
    }, 415)
  }).exec()
}
export function clearRipple(page: RipplePage) {
  clearTimeout(page.waveTimer)
  page.waveSerial = (page.waveSerial || 0) + 1
  if (page.data.wave) page.setData({wave: null})
}
