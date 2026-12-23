// This alias runs only in the standalone editor, before the atlas derives its byte maps.
import original from '@/modules/map/dev/terrainAtlasFixture.json'
import { restoreDraft } from '@/modules/map/dev/editor/draft'
const draft = sessionStorage.getItem('atlas-editor')
const saved = draft && (await restoreDraft(draft))
// When the bundled route layout changes, keep authored scenery and revalidate it.
export default saved &&
!saved.expansions?.length &&
saved.seed === original.seed &&
saved.checksum === original.checksum
  ? { ...original, scenery: saved.scenery }
  : saved || original
