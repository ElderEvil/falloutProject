import { creatureSeed } from '@/core/utils/creatureAssets'
import { arenaRigModel } from '@/modules/dwellers/models/dwellerRig'

/**
 * Deterministic humanoid rig for a raid participant or guard. The journal
 * carries ids and names, not portraits or gear, so named dwellers keep their
 * assembled preset while everyone else gets a stable sex-matched generic body.
 */
export function raidRigModel(actor: {
  id?: string | null
  name?: string | null
}): string | undefined {
  const name = actor.name?.trim()
  const key = actor.id?.trim() || name
  if (!key) return undefined
  const sex = Math.abs(creatureSeed(key)) % 2 === 0 ? 'female' : 'male'
  return arenaRigModel({
    id: key,
    name: name || key,
    race: 'human',
    gender: sex,
  })
}
