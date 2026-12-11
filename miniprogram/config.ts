export const simulator = wx.getSystemInfoSync().platform === 'devtools'

// The simulator can opt into the Mac tunnel for local debugging.
const useTunnel = simulator && wx.getStorageSync('useLocalTunnel') === true
export const API_BASE = useTunnel ? 'http://127.0.0.1:14301' : 'https://api.wolinbrand.com'
