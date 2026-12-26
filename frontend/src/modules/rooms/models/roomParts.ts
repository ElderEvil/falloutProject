import { getAbilityConfig } from '@/modules/dwellers/models/dweller'
import type { Room } from './room'
import type { Incident, IncidentAftermath } from '@/modules/combat/models/incident'

/**
 * Ordered sections the room detail modal renders, decided in one place.
 * Phase 1 keeps each room type's composition exactly as before — only the
 * decision point moved here (roadmap: Room Detail Part Registry).
 */
export type RoomPart =
  | 'preview'
  | 'info'
  | 'productionStats'
  | 'storageMaintenance'
  | 'radioStats'
  | 'crafting'
  | 'dwellerList'
  | 'arena'
  | 'overseerBriefing'
  | 'overseerOversight'
  | 'actions'
  | 'radioControls'
  | 'training'
  | 'responseStation'
  | 'incident'
  | 'aftermath'
  | 'barbershop'

// Special rooms are identified by their seed-data-stable names; the string
// matching lives here and nowhere else.
export function isRadioRoom(room: Pick<Room, 'name'> | null): boolean {
  return room?.name.toLowerCase().includes('radio') ?? false
}

export function isVaultDoor(room: Room | null): boolean {
  return room?.name.toLowerCase() === 'vault door'
}

export function isElevator(room: Room | null): boolean {
  return room?.name.toLowerCase() === 'elevator'
}

/** A corridor reserves a slot for a later room; it holds nobody and rounds no queue. */
export function isCorridor(room: Pick<Room, 'name'> | null): boolean {
  return room?.name.trim().toLowerCase() === 'corridor'
}

/** The Barbershop is matched by exact name, mirroring the backend predicate (not its `misc.` category). */
export function isBarbershop(room: Pick<Room, 'name'> | null): boolean {
  return room?.name.trim().toLowerCase() === 'barbershop'
}

export function isOverseersOffice(room: Room | null): boolean {
  return room?.name?.toLowerCase() === "overseer's office"
}

/** A room contributes to resource production when it is a production room with an ability. */
export function producesResources(room: Room | null): boolean {
  return room?.category.toLowerCase() === 'production' && !!room.ability
}

/** What a room makes, in the words the player uses. */
export function roomProduct(room: Room): string {
  const name = room.name.trim().toLowerCase()
  if (name === 'medbay') return 'Stimpaks'
  if (name === 'science lab') return 'RadAway'
  if (room.ability?.toLowerCase() === 'endurance') return 'Power, food and water'
  return getAbilityConfig(room.ability)?.resourceName ?? 'Resources'
}

export function isLivingQuarters(room: Room): boolean {
  return (
    room.category === 'capacity' &&
    room.ability === 'charisma' &&
    room.name.toLowerCase().includes('living')
  )
}

export function isStorageRoom(room: Pick<Room, 'category' | 'ability'> | null): boolean {
  return room?.category.toLowerCase() === 'capacity' && room.ability === 'endurance'
}

export type ResourceName = 'power' | 'food' | 'water'

/**
 * Room ability → produced resource, mirroring the backend's `_apply_room_production`
 * (strength → power, agility → food, perception → water). Endurance rooms produce
 * every resource, so they are the fallback when no dedicated room exists.
 */
const RESOURCE_ABILITIES: Record<ResourceName, Room['ability'][]> = {
  power: ['strength', 'endurance'],
  food: ['agility', 'endurance'],
  water: ['perception', 'endurance'],
}

/** Maps a backend warning type (`critical_food`, `critical_dehydration`, …) to its resource. */
export function resourceFromWarning(type: string): ResourceName | null {
  if (type.includes('power')) return 'power'
  if (type.includes('food')) return 'food'
  if (type.includes('water') || type === 'critical_dehydration') return 'water'
  return null
}

/** The production room a player would open to fix a resource shortfall, or null if none exists. */
export function findProductionRoom(rooms: Room[], resource: ResourceName): Room | null {
  for (const ability of RESOURCE_ABILITIES[resource]) {
    const match = rooms.find((room) => producesResources(room) && room.ability === ability)
    if (match) return match
  }
  return null
}

export function isCraftingRoom(room: Room | null): boolean {
  return room?.category.toLowerCase() === 'crafting'
}

export function isThemeWorkshop(room: Pick<Room, 'category'> | null): boolean {
  return room?.category.toLowerCase() === 'theme'
}

export function isTrainingRoom(room: Room | null): boolean {
  return room?.category.toLowerCase() === 'training'
}

/** The Response Station has its own management surface; matched by category, not name. */
export function isResponseStation(room: Room | null): boolean {
  return room?.category.toLowerCase() === 'response'
}

/** Catalog a workshop crafts; workshop name-matching lives only here. */
export function craftingItemType(room: Room | null): 'weapon' | 'outfit' | 'theme' | null {
  if (!room) return null
  if (isThemeWorkshop(room)) return 'theme'
  if (!isCraftingRoom(room)) return null
  const name = room.name.toLowerCase()
  if (name.includes('weapon')) return 'weapon'
  if (name.includes('outfit')) return 'outfit'
  return null
}

/** Whether anyone can be posted here at all. */
export function takesCrew(room: Room): boolean {
  return !isElevator(room) && !isCorridor(room) && !isBarbershop(room)
}

/** The one button a room puts first in its bottom bar. */
export interface RoomMainAction {
  label: string
  icon: string
  disabled: boolean
  destructive?: boolean
  run: () => void
}

/** What a panel that fills the whole window tells the bottom bar. */
export interface RoomPanel {
  mainAction: RoomMainAction | null
  /** Nothing about the room can change now. */
  locked?: boolean
  /** Leaves the step the player is in, when there is one. */
  back?: (() => void) | null
}

/** What the room calls the people posted to it. */
export function crewNoun(room: Room | null): 'worker' | 'trainee' | 'resident' | 'guard' {
  if (isTrainingRoom(room)) return 'trainee'
  if (room && isLivingQuarters(room)) return 'resident'
  return isVaultDoor(room) ? 'guard' : 'worker'
}

export function getRoomDetailParts(
  room: Room | null,
  incident?: Incident | null,
  aftermath?: IncidentAftermath | null
): RoomPart[] {
  if (!room) return []

  // The arena detail renders its own preview + fight state instead of the
  // generic sections. Incidents never strike an Arena.
  if (room.category.toLowerCase() === 'arena') return ['arena', 'actions']

  // A corridor has no crew or upgrades — only the convert action.
  if (isCorridor(room)) return ['preview', 'info', 'actions']

  // A live incident is room *state*, not room type: it replaces every generic
  // section with the combat overlay (scene + log + responder action).
  if (incident) return ['incident']

  // An unresolved aftermath stays until dismissed; a live incident outranks it.
  if (aftermath) return ['aftermath']

  const parts: RoomPart[] = ['preview', 'info']
  // Clients visit the Barbershop; nobody is posted there.
  if (isBarbershop(room)) return [...parts, 'barbershop', 'actions']
  if (isOverseersOffice(room)) parts.push('overseerBriefing', 'overseerOversight')
  if (isStorageRoom(room)) parts.push('storageMaintenance')
  if (isRadioRoom(room)) parts.push('radioStats')
  else if (producesResources(room)) parts.push('productionStats')
  if (craftingItemType(room)) parts.push('crafting')
  if (isTrainingRoom(room)) parts.push('training')
  if (isResponseStation(room)) parts.push('responseStation')
  parts.push('dwellerList', 'actions')
  if (isRadioRoom(room)) parts.push('radioControls')
  return parts
}

export function hasPart(parts: RoomPart[], part: RoomPart): boolean {
  return parts.includes(part)
}
