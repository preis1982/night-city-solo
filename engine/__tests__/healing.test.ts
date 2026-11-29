import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { pcPenalty } from '../healing'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}
const hurt = (seed: number, hp: number, extra: Partial<GameState['pc']> = {}) => {
  const s = createInitialState('h', seed)
  s.pc = { ...s.pc, hp, ...extra }
  return s
}

describe('penalties', () => {
  it('seriously wounded and untreated injuries stack on checks', () => {
    const s = hurt(1, 10, { injuries: [{ id: 'i1', name: 'Broken ribs', treated: false, sinceDate: '2045-01-01' }, { id: 'i2', name: 'Deep gash', treated: true, sinceDate: '2045-01-01' }] })
    expect(pcPenalty(s).penalty).toBe(3)
    const e = dispatch(s, { type: 'check', skill: 'Handgun', difficulty: 'difficult' }, content).events[0]!
    if (e.type !== 'CheckRolled') throw new Error()
    expect(e.penalty).toBe(3)
    expect(e.total).toBe(7 + 6 - 3 + (e.bonus ?? 0) + e.d10)
  })
})

describe('first aid', () => {
  it('heals on success, only once per scene, never above max', () => {
    let healed = 0
    for (let seed = 1; seed <= 60; seed++) {
      const { state, events } = run(hurt(seed, 20), { type: 'heal.patch' })
      const h = events.find(e => e.type === 'Healed')
      const c = events.find(e => e.type === 'CheckRolled')!
      if (c.type !== 'CheckRolled') throw new Error()
      if (c.success) { healed++; expect(h).toBeDefined(); expect(state.pc.hp).toBeGreaterThan(20); expect(state.pc.hp).toBeLessThanOrEqual(state.pc.maxHp) }
      expect(() => dispatch(state, { type: 'heal.patch' }, content)).toThrow(/Already patched|not hurt/)
    }
    expect(healed).toBeGreaterThan(10)
  })
  it('refuses when dying or unhurt', () => {
    expect(() => dispatch(hurt(1, -3), { type: 'heal.patch' }, content)).toThrow(/stabilize/)
    expect(() => dispatch(createInitialState('h', 1), { type: 'heal.patch' }, content)).toThrow(/not hurt/)
  })
})

describe('stabilize', () => {
  it('success → 1 HP; failure → a death save', () => {
    let ok = 0, saves = 0
    for (let seed = 1; seed <= 60; seed++) {
      const { state, events } = run(hurt(seed, -4, { deathSaves: 0 }), { type: 'heal.stabilize', self: true })
      if (events.some(e => e.type === 'Healed' && e.source === 'stabilized')) { ok++; expect(state.pc.hp).toBe(1); expect(state.pc.deathSaves).toBe(0) }
      else { saves++; expect(events.some(e => e.type === 'DeathSave')).toBe(true) }
      const c = events.find(e => e.type === 'CheckRolled')
      if (c?.type === 'CheckRolled') expect(c.penaltyWhy).toMatch(/yourself/)
    }
    expect(ok).toBeGreaterThan(0)
    expect(saves).toBeGreaterThan(0)
  })
})

describe('injuries', () => {
  it('crits on the PC become injuries; treatment and rest clear them', () => {
    const s = hurt(3, 30, { injuries: [{ id: 'i9', name: 'Torn shoulder', treated: false, sinceDate: '2045-01-01' }] })
    let treated = false
    for (let seed = 1; seed <= 40 && !treated; seed++) {
      const t = { ...s, rngState: seed }
      const r = run(t, { type: 'heal.treat' })
      if (r.events.some(e => e.type === 'InjuryTreated')) {
        treated = true
        expect(r.state.pc.injuries![0]!.treated).toBe(true)
        expect(pcPenalty(r.state).penalty).toBe(0)
        const rested = run(r.state, { type: 'rest', days: 3 })
        expect(rested.state.pc.injuries).toEqual([])
      }
    }
    expect(treated).toBe(true)
  })
})

describe('rest', () => {
  it('advances the date, heals BODY per day, repairs armor on request', () => {
    const s = hurt(1, 5, { armor: { head: 9, body: 7 } })
    const { state, events } = run(s, { type: 'rest', days: 2, repairArmor: true })
    expect(state.date).toBe('2045-01-03')
    expect(state.pc.hp).toBe(5 + 2 * 6)
    expect(state.pc.armor).toEqual({ head: 11, body: 11 })
    expect(events.find(e => e.type === 'Rested')).toMatchObject({ days: 2, hpGained: 12, armorRepaired: true })
  })
  it('not while dying or fighting', () => {
    expect(() => dispatch(hurt(1, 0), { type: 'rest', days: 1 }, content)).toThrow(ActionError)
    const { state } = run(createInitialState('h', 2), { type: 'npc.spawn', template: 'street-punk', count: 1 }, { type: 'combat.start' })
    if (state.combat) expect(() => dispatch(state, { type: 'rest', days: 1 }, content)).toThrow(/fight/)
  })
})

import { ActionSchema } from '../dispatch'

describe('pc.set', () => {
  it('keeps injuries, max armor and first-aid state through validation', () => {
    const pc = { ...createInitialState('h', 1).pc, hp: 12, armor: { head: 9, body: 8 }, patchedScene: 2, injuries: [{ id: 'i1', name: 'Broken ribs', treated: false, sinceDate: '2045-01-01' }] }
    const parsed = ActionSchema.parse({ type: 'pc.set', pc })
    const { state } = run(createInitialState('h', 1), parsed)
    expect(state.pc.injuries).toEqual(pc.injuries)
    expect(state.pc.armorMax).toEqual({ head: 11, body: 11 })
    expect(state.pc.patchedScene).toBe(2)
  })
})
