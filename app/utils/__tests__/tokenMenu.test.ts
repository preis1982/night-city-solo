import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../../../engine/content/load-node'
import { dispatch, type Action } from '../../../engine/dispatch'
import { createInitialState } from '../../../engine/state'
import type { GameState } from '../../../engine/types'
import { buildTokenMenu } from '../tokenMenu'

const content = loadContent(fileURLToPath(new URL('../../../content', import.meta.url)))
const run = (s: GameState, ...as: Action[]) => as.reduce((st, a) => dispatch(st, a, content).state, s)
const MAP = { width: 14, height: 8, features: [{ kind: 'wall' as const, x: 6, y: 0, w: 1, h: 5 }], pc: { x: 1, y: 2 }, npcs: [] }
const noChrome = () => false
const labels = (items: ReturnType<typeof buildTokenMenu>) => items.map(i => i.label)

describe('token menu', () => {
  it('outside a fight: social options, attack with confirm, focus', () => {
    const s = run(createInitialState('m', 1), { type: 'npc.add', name: 'Rix', role: 'fixer' })
    const items = buildTokenMenu(s, s.npcs[0]!.id, noChrome)
    expect(labels(items)).toEqual(expect.arrayContaining(['Talk to Rix', 'Read them', 'Persuade', 'Intimidate', 'Bribe', 'Attack Rix', 'Focus in lists']))
    expect(items.find(i => i.label === 'Talk to Rix')!.actions).toBeUndefined() // GM interprets it
    expect(items.find(i => i.label === 'Attack Rix')!.confirm).toBeTruthy()
    expect(items.find(i => i.label === 'Persuade')!.detail).toMatch(/Persuasion 9 vs DV 15/)
    expect(labels(items)).not.toContain('Pick their pocket') // Nyx has no Pick Pocket skill
  })

  it('in a fight on a map: guns need sight, blades need reach', () => {
    let s = run(createInitialState('m', 3), { type: 'scene.open', title: 'x', intent: '' }, { type: 'map.set', map: MAP }, { type: 'npc.spawn', template: 'street-punk', count: 1 })
    const foe = s.npcs[0]!.id
    s.scene!.map!.tokens[foe] = { x: 10, y: 2 } // behind the wall
    s = run(s, { type: 'combat.start' })
    if (!s.combat || s.combat.order[s.combat.turn]!.id !== 'pc' || s.npcs[0]!.status !== 'active') return
    s.scene!.map!.tokens[foe] = { x: 10, y: 2 }
    s.scene!.map!.tokens.pc = { x: 1, y: 2 }
    const items = buildTokenMenu(s, foe, noChrome)
    expect(items.find(i => i.label === 'Shoot with Heavy Pistol')!.disabled).toBe('no line of sight')
    expect(items.find(i => i.label === 'Strike with Combat Knife')!.disabled).toMatch(/out of reach/)
    expect(labels(items)).not.toContain('Hack their cyberware') // no hacking skill
    s.scene!.map!.tokens.pc = { x: 9, y: 2 }
    const close = buildTokenMenu(s, foe, noChrome)
    expect(close.find(i => i.label === 'Shoot with Heavy Pistol')!.disabled).toBeUndefined()
    expect(close.find(i => i.label === 'Strike with Combat Knife')!.disabled).toBeUndefined()
  })

  it('hacking appears only with the skill and a chromed target', () => {
    let s = run(createInitialState('m', 2), { type: 'npc.spawn', template: 'gang-lieutenant', count: 1 })
    s.pc.skills.push({ name: 'Electronics/Security Tech', stat: 'TECH', level: 5 })
    s = run(s, { type: 'combat.start' })
    if (!s.combat) return
    expect(labels(buildTokenMenu(s, s.npcs[0]!.id, () => true))).toContain('Hack their cyberware')
    expect(labels(buildTokenMenu(s, s.npcs[0]!.id, () => false))).not.toContain('Hack their cyberware')
  })

  it('downed people can be searched or helped; you can patch yourself', () => {
    const s = run(createInitialState('m', 1), { type: 'npc.add', name: 'Kid' })
    s.npcs[0]!.status = 'down'
    const downed = buildTokenMenu(s, s.npcs[0]!.id, noChrome)
    expect(labels(downed)).toEqual(['First aid on Kid', 'Finish them off', 'Interrogate', 'Search them', 'Focus in lists'])
    expect(downed.find(i => i.label === 'First aid on Kid')!.actions).toEqual([{ type: 'heal.npc', id: s.npcs[0]!.id }])
    expect(downed.find(i => i.label === 'Finish them off')!.confirm).toBeTruthy()
    s.pc.hp = 10
    expect(buildTokenMenu(s, 'pc', noChrome).find(i => i.label === 'First aid on yourself')!.disabled).toBeUndefined()
  })
})
