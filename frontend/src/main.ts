import './assets/tailwind.css' // Tailwind CSS should be imported first
import './assets/main.css' // Custom styles should be imported after

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { loadOfflineIcons } from './core/icons/offline'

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
