// Environment detection has no bridge listeners, state stores or initialization side effects.
export const isTauri = !!window.__WUWA_TAURI__
export const isTestHost = import.meta.env.DEV && !isTauri && !!window.__WUWA_TEST_HOST__?.webview
export const isDesktop = isTauri || isTestHost
export const shareOrigin = isDesktop ? 'https://ww.songe.li' : location.origin
const query = new URLSearchParams(location.search)
export const isShowcase = !isDesktop && query.get('showcase') === '1'
export const isMockHost = !isDesktop && (isShowcase || query.get('mock') === '1')
export const captureAvailable = isDesktop || isMockHost
