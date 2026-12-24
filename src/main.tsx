import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { imageUrl } from '#src/lib/image-cdn.ts'
import { usePreferencesStore } from './stores/preferences.ts'
import { App } from './app/App.tsx'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './theme.css'
const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
function updateFavicon() {
  favicon.href = imageUrl(imageLinks['app-icon.png'], usePreferencesStore.getState().language)
}
updateFavicon()
const unsubscribe = usePreferencesStore.subscribe((current, previous) => {
  if (current.language !== previous.language) updateFavicon()
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

void usePreferencesStore.getState().initialize()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
