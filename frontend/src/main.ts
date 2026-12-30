import './assets/tailwind.css' // Tailwind CSS should be imported first
import './assets/main.css' // Custom styles should be imported after

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { loadOfflineIcons } from './core/icons/offline'

// A deploy can retire lazy chunks while a tab is open. Check for a new entry
// before offering a reload, and leave the original import error intact.
async function checkForNewBuild() {
  const response = await fetch('/', { cache: 'no-store' })
  if (!response.ok) return
  const latest = new DOMParser().parseFromString(await response.text(), 'text/html')
  const entry = latest.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')
  if (!entry || Array.from(document.scripts).some((script) => script.src === entry.src)) return
  window.removeEventListener('vite:preloadError', onPreloadError)
  if (window.confirm('A new game version is available. Reload now? Unsaved edits will be lost.')) {
    window.location.reload()
  }
}

let checkingBuild = false
function onPreloadError() {
  if (checkingBuild) return
  checkingBuild = true
  void checkForNewBuild()
    .catch((error) => console.warn('Unable to check for a new game version', error))
    .finally(() => {
      checkingBuild = false
    })
}

if (!import.meta.env.MODE.startsWith('desktop')) {
  window.addEventListener('vite:preloadError', onPreloadError)
}

// Register the bundled glyphs before the first render: icons resolve locally, and the
// subset stays out of the critical path as a dynamic chunk.
// A failed chunk only costs the glyphs; the app still has to start.
await loadOfflineIcons().catch((error) => console.error('Unable to load icons', error))

const app = createApp(App)

app.use(createPinia())
app.use(router)

app.mount('#app')
if (import.meta.env.MODE === 'desktop' || import.meta.env.MODE === 'desktop-dev') {
  void import('@/core/utils/desktop')
    .then(({ initializeDesktop }) => initializeDesktop())
    .catch((error) => console.error('Unable to initialize desktop integration', error))
}
