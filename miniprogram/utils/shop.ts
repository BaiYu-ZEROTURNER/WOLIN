import { API_BASE, simulator } from '../config'

export type Variant = { color: string; size: string; stock: number }
export type Product = {
  id: string; name: string; price: number; shipping: number; image: string
  description: string; sizeGuide: string; active: boolean; variants: Variant[]
}
type Culture = {title: string; intro: string; values: {title: string; body: string}[]; image: string}
type Site = { revision?: number; banners?: {image: string; alt: string}[]; culture?: Culture; about: string; teamImage: string; works: {title: string; description: string; images: string[]}[] }
export const money = (fen: number) => (fen / 100).toFixed(2).replace(/\.00$/, '')
export const asset = (src: string) => !src || src.startsWith('/assets/') ? src : API_BASE + src
export const notice = (error: Error) => wx.showModal({ title: '操作提示', content: error.message || '请稍后重试', showCancel: false })
export const confirmation = (title: string, content: string, confirmText: string) =>
  new Promise<boolean>(resolve => wx.showModal({
    title, content, confirmText, confirmColor: '#496879',
    success: (result: any) => resolve(result.confirm), fail: () => resolve(false)
  }))

function request<T>(path: string, method: 'GET'|'POST' = 'GET', data?: object, token?: string): Promise<T> {
  return new Promise((resolve, reject) => wx.request({
    url: API_BASE + '/api' + path, method, data, timeout: 12000,
    header: token ? {Authorization: 'Bearer ' + token} : {},
    success(response: any) {
      if (response.statusCode >= 200 && response.statusCode < 300) return resolve(response.data)
      reject(Object.assign(new Error(response.data?.error || '服务暂时不可用，请重试'), {status: response.statusCode}))
    },
    fail(error: {errMsg: string}) {
      console.warn(method, API_BASE + '/api' + path, error.errMsg)
      reject(new Error(simulator ? API_BASE + '/api' + path + '：' + error.errMsg : '连接失败，请检查服务地址或网络后重试'))
    }
  }))
}
export const getMode = () => request<{mode: 'preview'|'web'|'live'}>('/config')
let sessionPromise: Promise<string> | undefined
async function openSession(): Promise<string> {
  const {mode} = await getMode()
  const storeKey = 'campus-session:' + API_BASE + ':' + mode
  const existing = wx.getStorageSync(storeKey)
  if (existing) return existing
  const credentials = mode !== 'preview' ? await new Promise<{code: string}>((resolve, reject) =>
    wx.login({success: (result: any) => result.code ? resolve({code: result.code}) : reject(new Error('微信登录失败')), fail: () => reject(new Error('微信登录失败'))})
  ) : {}
  const result = await request<{token: string}>('/session', 'POST', credentials)
  wx.setStorageSync(storeKey, result.token)
  return result.token
}
async function authorized<T>(path: string, method: 'GET'|'POST' = 'GET', data?: object): Promise<T> {
  sessionPromise = sessionPromise || openSession()
  const current = sessionPromise
  try {
    const token = await current
    return await request<T>(path, method, data, token)
  } catch (error) {
    if (current === sessionPromise) sessionPromise = undefined
    if ((error as any).status === 401) {
      const {mode} = await getMode()
      wx.removeStorageSync('campus-session:' + API_BASE + ':' + mode)
    }
    throw error
  }
}
let catalog: Product[] = []
let pendingCatalog: Promise<Product[]> | undefined
export const cachedCatalog = () => catalog
export function loadCatalog(): Promise<Product[]> {
  if (!pendingCatalog) pendingCatalog = request<Product[]>('/products').then(rows => {
    catalog = rows.map(row => ({...row, image: asset(row.image)}))
    return catalog
  }).finally(() => { pendingCatalog = undefined })
  return pendingCatalog
}
export const loadSite = () => request<Site>('/content').catch((error: Error & {status?: number}) => {
  if (simulator && !error.status) {
    return require('./preview-content.js') as Site
  }
  throw error
}).then(site => {
  // Preview the pending brand update only against the original, unedited server seed.
  if (simulator && site.revision === 0 && site.culture?.title === '从校园日常出发') {
    const bundled = require('./preview-content.js')
    return { ...site, about: bundled.about, culture: bundled.culture }
  }
  return site
}).then(site => ({
  ...site, teamImage: asset(site.teamImage),
  banners: (Array.isArray(site.banners) ? site.banners : []).slice(0, 6).filter(banner => !!banner.image)
    .map((banner, index) => ({key: 'banner-' + index, image: asset(banner.image), alt: banner.alt || '服饰作品'})),
  culture: {
    title: site.culture?.title || '团队文化', intro: site.culture?.intro || '',
    values: (site.culture?.values || []).map((value, index) => ({...value, key: 'value-' + index})),
    image: asset(site.culture?.image || '/assets/culture.jpg')
  },
  works: site.works.map((work, index) => ({...work, key: 'work-' + index, images: work.images.map(asset)}))
}))
export const submitInquiry = (data: object) => request('/inquiries', 'POST', data)
export async function myOrders() {
  const history = await authorized<{orders: any[]; canManage: boolean} | any[]>('/orders?view=history')
  // Servers predating the history view return the original orders array.
  if (Array.isArray(history)) {
    return {orders: history, canManage: history.length > 0 && (await getMode()).mode !== 'web'}
  }
  return history
}
export const createOrder = (data: object) => authorized<any>('/orders', 'POST', data)
export const cancelOrder = (id: string) => authorized<any>('/orders/' + encodeURIComponent(id) + '/cancel', 'POST', {})
export const syncOrder = (id: string) => authorized<any>('/orders/' + encodeURIComponent(id) + '/sync', 'POST', {})
export async function payOrder(id: string): Promise<string> {
  const {mode} = await getMode()
  if (mode === 'preview' && !await confirmation('模拟支付', '这是测试订单，此操作不会扣款。', '确认模拟')) return '订单待付款'
  const result = await authorized<any>('/orders/' + encodeURIComponent(id) + '/pay', 'POST', {})
  if (result.order) return result.mode === 'preview' && result.order.state === '已付款' ? '模拟支付成功' : result.order.state
  if (result.mode !== 'live' || !result.params) throw new Error('请在订单中核对支付状态')
  await new Promise<void>((resolve, reject) => wx.requestPayment({
    ...result.params, success: () => resolve(),
    fail: (result: any) => reject(new Error(result.errMsg?.includes('cancel') ? '已取消支付，可在订单中继续付款' : '请在订单中核对支付状态'))
  }))
  const latest = await syncOrder(id)
  return latest.state === '待付款' ? '支付结果确认中' : latest.state
}
