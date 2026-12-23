import { createApp } from 'vue'
import { loadOfflineIcons } from '@/core/icons/offline'
import WorldEditor from '@/modules/map/dev/editor/WorldEditor.vue'

await loadOfflineIcons()
createApp(WorldEditor).mount('#editor')
