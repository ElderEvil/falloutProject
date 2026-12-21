// This alias runs only in the standalone editor, before the atlas derives its byte maps.
import original from '@/modules/map/dev/terrainAtlasFixture.json'
const draft = sessionStorage.getItem('atlas-editor')
const saved = draft && JSON.parse(draft)
// When the bundled route layout changes, keep authored scenery and revalidate it.
export default saved && saved.seed === original.seed && saved.checksum === original.checksum
  ? { ...original, scenery: saved.scenery }
  : saved || original
