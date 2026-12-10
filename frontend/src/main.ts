import './assets/tailwind.css' // Tailwind CSS should be imported first
import './assets/main.css' // Custom styles should be imported after

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { isTauri } from '@tauri-apps/api/core'
import App from './App.vue'
import router from './router'
import { loadOfflineIcons } from './core/icons/offline'

// Register the bundled glyphs before the first render: icons resolve locally, and the
// subset stays out of the critical path as a dynamic chunk.
await loadOfflineIcons()

const app = createApp(App)

app.use(createPinia())
app.use(router)

app.mount('#app')
if (import.meta.env.MODE === 'desktop' || import.meta.env.MODE === 'desktop-dev') {
  void import('@/core/utils/desktop')
    .then(({ initializeDesktop }) => initializeDesktop())
    .catch((error) => console.error('Unable to initialize desktop integration', error))
}
if (isTauri()) {
  void import('@/core/utils/desktop')
    .then(({ initializeNativeNotifications }) =>
      initializeNativeNotifications((route) => void router.push(route))
    )
    .catch((error) => console.error('Unable to initialize native notifications', error))
}
