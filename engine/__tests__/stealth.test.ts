import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { distance } from '../grid'
import { LayoutSpecSchema } from '../mapbuild'
import { createInitialState } from '../state'
import { alertLevel, stageDv } from '../stealth'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}
const PLAN = {
  objective: 'copy the ledger from the back office', security: 'standard' as const, guards: 2, cameras: true, guardTemplate: 'corp-security',
  stages: [{ title: 'Past the loading bay', description: '' }, { title: 'Through the hall', description: '' }, { title: 'Into the office', description: '' }],
}
function site(seed: number) {
  const s0 = run(createInitialState('st', seed), { type: 'location.add', name: 'Depot', enter: true }).state
  return run(s0,
    { type: 'scene.open', title: 'Break-in', intent: 'get the ledger', locationId: s0.locations[0]!.id },
    { type: 'map.build', spec: LayoutSpecSchema.parse({ archetype: 'warehouse', size: 'large', enclosure: 'indoors', exits: [{ side: 'south', kind: 'door', label: 'side door' }], props: [{ kind: 'cover', size: 'long', place: 'center', label: 'crates' }] }) },
    { type: 'stealth.start', plan: PLAN })
}

describe('stealth', () => {
  it('starts with unaware guards on the map and an objective at the far end', () => {
    const { state, events } = site(1)
    expect(events.some(e => e.type === 'InfiltrationStarted')).toBe(true)
    expect(state.stealth).toMatchObject({ stage: 0, alert: 0, status: 'active' })
    for (const id of state.stealth!.guardIds) {
      expect(state.npcs.find(n => n.id === id)).toMatchObject({ hostile: false, role: 'guard' })
      expect(state.scene!.map!.tokens[id]).toBeDefined()
    }
    expect(state.stealth!.target).toBeDefined()
  })

  it('DV = security + alert − cameras bonus (not for hacking itself)', () => {
    const { state } = site(1)
    const inf = { ...state.stealth! }
    expect(stageDv(inf, 'sneak')).toBe(15)
    expect(stageDv({ ...inf, alert: 2 }, 'sneak')).toBe(17)
    expect(stageDv({ ...inf, alert: 4, camerasDown: true }, 'sneak')).toBe(17)
    expect(stageDv({ ...inf, camerasDown: true }, 'hack')).toBe(15)
    expect([0, 2, 4, 6].map(alertLevel)).toEqual(['calm', 'suspicious', 'alarmed', 'lockdown'])
  })

  it('every run ends: done, or loud with a real fight against the same guards', () => {
    let done = 0, loud = 0
    for (let seed = 1; seed <= 60; seed++) {
      let { state } = site(seed)
      const start = state.scene!.map!.tokens.pc!
      for (let i = 0; i < 40 && state.stealth!.status === 'active'; i++) state = run(state, { type: 'stealth.attempt', approach: 'sneak' }).state
      const inf = state.stealth!
      expect(['done', 'loud']).toContain(inf.status)
      if (inf.status === 'done') {
        done++
        expect(distance(state.scene!.map!.tokens.pc!, inf.target!)).toBeLessThan(distance(start, inf.target!))
      }
      else {
        loud++
        expect(state.combat).not.toBeNull()
        for (const id of inf.guardIds) expect(state.npcs.find(n => n.id === id)!.hostile).toBe(true)
      }
    }
    expect(done).toBeGreaterThan(0)
    expect(loud).toBeGreaterThan(0)
  })

  it('a clean run is worth more IP than a messy one', () => {
    for (let seed = 1; seed <= 200; seed++) {
      let { state, events } = site(seed)
      const all = [...events]
      for (let i = 0; i < 3 && state.stealth!.status === 'active'; i++) { const r = run(state, { type: 'stealth.attempt', approach: 'sneak' }); state = r.state; all.push(...r.events) }
      if (state.stealth!.status === 'done' && state.stealth!.alert === 0) {
        expect(all.some(e => e.type === 'IpAwarded' && e.amount === 10)).toBe(true)
        return
      }
    }
    throw new Error('no ghost run in 200 seeds')
  })

  it('bribes cost money; hacked cameras make later stages easier; you can walk away', () => {
    let { state } = site(3)
    state.pc.eddies = 1000
    const r = run(state, { type: 'stealth.attempt', approach: 'bribe' })
    expect(r.state.pc.eddies).toBe(750)
    state.pc.eddies = 10
    expect(() => dispatch(state, { type: 'stealth.attempt', approach: 'bribe' }, content)).toThrow(/bribe/)
    for (let seed = 1; seed < 40; seed++) {
      const h = run({ ...structuredClone(state), rngState: seed }, { type: 'stealth.attempt', approach: 'hack' })
      if (h.events.some(e => e.type === 'StealthAttempt' && e.success)) { expect(h.state.stealth!.camerasDown).toBe(true); break }
    }
    const ab = run(state, { type: 'stealth.abort' })
    expect(ab.state.stealth!.status).toBe('aborted')
    expect(() => dispatch(ab.state, { type: 'stealth.attempt', approach: 'sneak' }, content)).toThrow(ActionError)
  })

  it('going loud starts the fight immediately', () => {
    const { state } = run(site(5).state, { type: 'stealth.loud' })
    expect(state.stealth!.status).toBe('loud')
    expect(state.combat).not.toBeNull()
  })
})

import { guardSight, objectivePoint } from '../stealth'
import { buildMap } from '../grid'
describe('guards and the objective on the map', () => {
  const m = buildMap({ width: 14, height: 8, features: [{ kind: 'cover', x: 6, y: 3, w: 1, h: 2, label: 'crates' }, { kind: 'obstacle', x: 11, y: 1, w: 2, h: 2, label: 'office block' }], pc: { x: 1, y: 6 }, npcs: [] })
  it('crouching behind cover hides you from a guard', () => {
    const seen = guardSight(m, { x: 3, y: 4 })
    expect(seen.has('5,4')).toBe(true) // open floor in front of the crates
    expect(seen.has('7,4')).toBe(false) // right behind the crates
  })
  it('the objective goes next to the feature it names', () => {
    const p = objectivePoint(m, 'copy the ledger in the office block')
    expect(Math.max(Math.abs(p.x - 11.5), Math.abs(p.y - 1.5))).toBeLessThanOrEqual(2)
  })
})
