import { expect, test } from '@playwright/test'
import { json, mockApi } from './support/api'
import { standardApi, VAULT } from './support/data'
import { openAs } from './support/session'

test('dispatch once, resume a saved room after reload and send the party home', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const scout = {
    id: 'scout',
    first_name: 'Ada',
    last_name: 'Wells',
    level: 32,
    health: 100,
    max_health: 100,
    gender: 'female',
    status: 'idle',
    age_group: 'adult',
    rarity: 'common',
    vault_id: VAULT.id,
  }
  const quest = {
    id: 'pilot',
    title: 'Wonders of Science',
    quest_type: 'side',
    is_visible: true,
    short_description: 'Find the scientist',
    duration_minutes: 60,
    can_pack_supplies: true,
  }
  let starts = 0
  let turn = 0
  const posted: string[] = []
  const fighter = { ...scout, name: 'Ada Wells', power: 10 }
  const board = () =>
    starts
      ? {
          ...quest,
          party_dweller_ids: [scout.id],
          started_at: new Date().toISOString(),
          dungeon_status: turn === 0 ? 'waiting' : turn < 4 ? 'playing' : null,
          return_started_at: turn === 4 ? new Date().toISOString() : null,
          return_completes_at: turn === 4 ? new Date(Date.now() + 600000).toISOString() : null,
        }
      : quest
  const room = () => ({
    run_id: 'saved',
    party_ids: ['scout'],
    members: [{ ...scout, name: 'Ada Wells' }],
    supplies: {},
    room_total: 2,
    room_index: turn >= 3 ? 1 : 0,
    turn,
    status: turn === 0 ? 'waiting' : turn < 4 ? 'playing' : 'cleared',
    room_name: turn < 3 ? 'Lab' : 'Research wing',
    combat_state:
      turn === 2
        ? {
            round: 2,
            next_attack_team: 'A',
            events: [],
            fighters: [
              { ...fighter, active_skill: { name: 'Power shot', charge: 100, icon: 'gun-rifle' } },
              { ...fighter, id: 'hostile', name: 'Lab guard' },
            ],
          }
        : null,
    node:
      turn === 2
        ? { kind: 'combat', prompt: 'Defeat the guard', options: [] }
        : turn < 2
          ? {
              kind: 'trivia',
              question: 'Which particle is negative?',
              options: [{ id: 'proton', label: 'Proton' }],
            }
          : { kind: 'finale', prompt: 'Save the scientist', options: [] },
  })
  let release!: () => void
  const delay = new Promise<void>((r) => {
    release = r
  })
  await mockApi(
    page,
    standardApi({
      extra: [
        { suffix: '/exit-requests', reply: json([]) },
        { path: '/api/v1/storage/vault/vault-1/items', reply: json({ items: [] }) },
        { path: '/api/v1/vaults/vault-1', reply: json(VAULT) },
        {
          prefix: '/api/v1/rooms/',
          reply: json([
            {
              id: 'office',
              name: "Overseer's Office",
              category: 'quests',
              tier: 2,
              vault_id: VAULT.id,
            },
          ]),
        },
        { path: '/api/v1/dwellers/vault/vault-1/', reply: json([scout]) },
        { path: '/api/v1/quests/', reply: json([quest]) },
        { path: '/api/v1/quests/vault-1/', reply: () => json([board()]) },
        { suffix: '/eligible-dwellers', reply: json([scout]) },
        { suffix: '/party', reply: json([{ dweller_id: scout.id }]) },
        {
          suffix: '/start',
          reply: async (route) => {
            starts++
            expect(route.request().postDataJSON().dweller_ids).toEqual([scout.id])
            await delay
            return json(board())
          },
        },
        {
          suffix: '/dungeon',
          reply: (route) => {
            if (route.request().method() === 'POST') {
              const action = route.request().postDataJSON()
              expect(action).toMatchObject({
                expected_turn: turn,
                run_id: 'saved',
                expected_room: room().room_index,
              })
              posted.push(action.choice_id ?? action.fighter_id ?? action.action)
              turn++
            }
            return json(room())
          },
        },
      ],
    })
  )
  const path = '/vault/vault-1/quests'
  await openAs(page, path, { dismissWhatsNew: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Start Quest').click({ timeout: 6000 })
  const modal = page.getByRole('dialog')
  await modal.getByText('Ada Wells').first().click({ timeout: 4000 })
  await modal.getByRole('button', { name: 'Start Quest' }).click({ timeout: 4000 })
  await expect(button('Sending party…')).toBeDisabled()
  release()
  await button('Enter dungeon').click()
  await button('Enter first room').click()
  await button('Proton').click()
  await expect(modal).toContainText('Defeat the guard')
  await page.reload()
  await button('Resume dungeon').click()
  await expect(modal).toContainText('Defeat the guard')
  await modal.getByRole('button', { name: /Power shot · 100%/ }).click()
  await expect(modal).toContainText('Save the scientist')
  await button('Complete and return').click()
  await expect(modal).toContainText('Area secured')
  await button('Back to quests').click()
  await expect(page.getByText('Travelling home')).toBeVisible()
  expect(starts).toBe(1)
  expect(posted).toEqual(['enter', 'proton', 'scout', 'resolve'])
})
