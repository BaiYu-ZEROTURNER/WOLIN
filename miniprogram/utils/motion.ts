// Native pages are retained on tab switches and while a child route is open.
// Alternate the two CSS animation names so the visible tab re-enters on return.
export function enterTab(page: {data: {motion?: string}; setData: (values: object) => void}) {
  page.setData({motion: page.data.motion === 'enter-odd' ? 'enter-even' : 'enter-odd'})
}

// Trigger composited motion only on content regions, keeping fixed checkout actions stable.
export function enterPage(page: {data: {routeMotion?: string}; setData: (values: object) => void}) {
  const previous = page.data.routeMotion
  const routeMotion = !previous ? 'route-forward' : previous === 'route-back-a' ? 'route-back-b' : 'route-back-a'
  page.setData({routeMotion})
}
