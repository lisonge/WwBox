import translations from './i18n/browser-compatibility/messages.json' with { type: 'json' }

declare const __MIN_CHROMIUM_MAJOR__: number

function showBrowserCompatibility() {
  if (window.__WUWA_TAURI__ || window.__WUWA_TEST_HOST__?.webview) return

  const ua = navigator.userAgent
  let version: RegExpExecArray | null
  let outdated = false
  // Chromium follows WebView2. Other engines retain their November 2024 baseline.
  if (/iPhone|iPad|iPod/.test(ua)) {
    version = /OS (\d+)[_.](\d+)/.exec(ua)
    if (version) outdated = +version[1] < 18 || (+version[1] === 18 && +version[2] < 1)
  } else if ((version = /(?:Chrome|Chromium)\/(\d+)/.exec(ua))) {
    outdated = +version[1] < __MIN_CHROMIUM_MAJOR__
  } else if ((version = /Firefox\/(\d+)/.exec(ua))) {
    outdated = +version[1] < 133
  } else if (/Safari\//.test(ua) && (version = /Version\/(\d+)(?:\.(\d+))?/.exec(ua))) {
    outdated = +version[1] < 18 || (+version[1] === 18 && +(version[2] || 0) < 1)
  } else if (/MSIE |Trident\/|Edge\//.test(ua)) {
    outdated = true
  }
  const forceShow =
    import.meta.env.DEV && /(?:^|[?&])devBrowserCompatibility=1(?:&|$)/.test(location.search)
  if (!outdated && !forceShow) return

  let saved: string | null = null
  try {
    saved = localStorage.getItem('wwbox-language')
  } catch {}
  const preferred = saved || navigator.languages?.[0] || navigator.language || 'en'
  const language = /^zh(?:-|$)/i.test(preferred) ? 'zh-CN' : 'en'
  const messages = translations[language]
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, style: string, text?: string) {
    const node = document.createElement(tag)
    node.style.cssText = style
    if (text) node.textContent = text
    return node
  }
  const dialog = document.createElement('dialog')
  const nativeDialog = typeof dialog.showModal === 'function' && typeof dialog.close === 'function'
  const overlay = nativeDialog ? dialog : document.createElement('div')
  overlay.style.cssText =
    'position:fixed;top:0;right:0;bottom:0;left:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;z-index:2147483647;background:rgba(0,0,0,.5);overflow:auto;padding:24px;box-sizing:border-box;color-scheme:light;font-family:inherit;font-size:16px;line-height:1.6;color:#222;text-align:left;'
  overlay.className = 'browser-compatibility-notice'
  overlay.lang = language
  const panel = element(
    'div',
    'box-sizing:border-box;width:100%;max-width:440px;margin:12vh auto 24px;padding:24px;background:#fff;border:1px solid #ddd;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.2);',
  )
  panel.appendChild(
    element('div', 'font-size:20px;font-weight:bold;margin:0 0 12px;', messages.title),
  )
  panel.appendChild(
    element('div', 'margin:0 0 24px;overflow-wrap:break-word;', messages.description),
  )
  const download = element(
    'a',
    'display:inline-block;margin:0 0 20px;color:#245bd7;text-decoration:underline;',
    messages.downloadChrome,
  )
  download.href =
    language === 'zh-CN' ? 'https://www.google.cn/chrome/' : 'https://www.google.com/chrome/'
  download.target = '_blank'
  download.rel = 'noopener noreferrer'
  panel.appendChild(download)
  const close = element(
    'button',
    'display:block;margin:0 0 0 auto;padding:8px 20px;background:#245bd7;color:#fff;border:1px solid #245bd7;border-radius:6px;font:inherit;cursor:pointer;',
    messages.close,
  )
  close.type = 'button'
  function dismiss() {
    if (nativeDialog) dialog.close()
    overlay.remove()
    if (!nativeDialog) document.removeEventListener('keydown', onKeyDown)
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.keyCode === 27) dismiss()
  }
  close.onclick = dismiss
  panel.appendChild(close)
  overlay.appendChild(panel)
  document.body.appendChild(overlay)
  if (nativeDialog) {
    dialog.addEventListener('cancel', function (event) {
      event.preventDefault()
      dismiss()
    })
    dialog.showModal()
  } else {
    document.addEventListener('keydown', onKeyDown)
  }
}

showBrowserCompatibility()
