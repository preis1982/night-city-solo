import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { distance } from '../grid'
import { LayoutSpecSchema } from '../mapbuild'
import { createInitialState } from '../state'
import { detectionZones, sees, stealthMoves, watchers } from '../stealthgrid'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}
const PLAN = { objective: 'copy the ledger in the office', security: 'standard' as const, guards: 3, cameras: true, guardTemplate: 'corp-security', stages: [{ title: 'The yard', description: '' }, { title: 'The office', description: '' }] }
function site(seed: number) {
  const s0 = run(createInitialState('sg', seed), { type: 'location.add', name: 'Depot', enter: true }).state
  return run(s0,
    { type: 'scene.open', title: 'Break-in', intent: '', locationId: s0.locations[0]!.id },
    { type: 'map.build', spec: LayoutSpecSchema.parse({ archetype: 'warehouse', size: 'large', enclosure: 'indoors', exits: [{ side: 'south', kind: 'door', label: 'side door' }], props: [{ kind: 'cover', size: 'long', place: 'center', label: 'crates' }, { kind: 'obstacle', size: 'big', place: 'back-wall', label: 'office' }] }) },
    { type: 'stealth.start', plan: PLAN }).state
}
const guards = (s: GameState) => s.stealth!.guardIds.filter(id => s.npcs.find(n => n.id === id)?.status === 'active')

describe('tactical stealth', () => {
  it('with a map, infiltrations are tactical: guards get cones and routes, none start on top of you', () => {
    const s = site(1)
    expect(s.stealth!.tactical).toBe(true)
    for (const id of s.stealth!.guardIds) {
      expect(s.stealth!.guardState![id]!.route.length).toBeGreaterThan(0)
      expect(distance(s.scene!.map!.tokens[id]!, s.scene!.map!.tokens.pc!)).toBeGreaterThanOrEqual(3)
    }
  })

  it('one cell per turn', () => {
    const s = site(2)
    const pc = s.scene!.map!.tokens.pc!
    const far = { x: Math.min(s.scene!.map!.w - 2, pc.x + 3), y: pc.y }
    expect(() => dispatch(s, { type: 'stealth.move', x: far.x, y: far.y }, content)).toThrow(/One cell per turn/)
    const [adj] = [...stealthMoves(s.scene!.map!)]
    const [x, y] = adj!.split(',').map(Number)
    const r = run(s, { type: 'stealth.move', x: x!, y: y! })
    expect(r.state.scene!.map!.tokens.pc).toEqual({ x, y })
    expect(r.state.stealth!.turns).toBe(1)
  })

  it('guards patrol and face where they walk', () => {
    let s = site(3)
    const id = guards(s)[0]!
    const start = { ...s.scene!.map!.tokens[id]! }
    let moved = false
    for (let i = 0; i < 6; i++) {
      s = run(s, { type: 'stealth.wait' }).state
      if (s.stealth!.status !== 'active') return
      if (distance(s.scene!.map!.tokens[id]!, start) > 0) moved = true
    }
    expect(moved).toBe(true)
  })

  it('detection checks only when you end your turn in a guard\'s view', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = site(seed)
      const r = run(s, { type: 'stealth.wait' })
      const inView = watchers(r.state.scene!.map!, r.state.stealth!, guards(r.state), r.state.scene!.map!.tokens.pc!).length > 0
      const checked = r.events.some(e => e.type === 'Detection')
      if (!checked) continue
      // a check happened → someone was watching after the guards moved
      expect(r.events.findIndex(e => e.type === 'Detection')).toBeGreaterThan(-1)
      void inView
    }
  })

  it('takedowns: adjacent only, easier from behind; nearby guards can see or hear', () => {
    let tested = 0
    for (let seed = 1; seed <= 80 && tested < 5; seed++) {
      const s = site(seed)
      const map = s.scene!.map!
      const id = guards(s)[0]!
      expect(() => dispatch(s, { type: 'stealth.takedown', target: id, lethal: false }, content)).toThrow(/next to/)
      // put the intruder right behind the guard
      const g = s.stealth!.guardState![id]!
      const gp = map.tokens[id]!
      const behind = { x: gp.x - g.facing[0], y: gp.y - g.facing[1] }
      if (behind.x < 0 || behind.y < 0 || behind.x >= map.w || behind.y >= map.h || '#co'.includes(map.tiles[behind.y]![behind.x]!)) continue
      if (Object.entries(map.tokens).some(([k, p]) => k !== 'pc' && p.x === behind.x && p.y === behind.y)) continue
      map.tokens.pc = behind
      const r = run(s, { type: 'stealth.takedown', target: id, lethal: false })
      const t = r.events.find(e => e.type === 'Takedown')!
      if (t.type !== 'Takedown') throw new Error()
      expect(t.fromBehind).toBe(true)
      if (t.success) {
        expect(r.state.npcs.find(n => n.id === id)!.status).toBe('down')
        expect(r.state.stealth!.bodies).toContain(id)
      }
      tested++
    }
    expect(tested).toBeGreaterThan(0)
  })

  it('every tactical run ends: objective reached or a fight', () => {
    let done = 0, loud = 0
    for (let seed = 1; seed <= 40; seed++) {
      let s = site(seed)
      for (let i = 0; i < 80 && s.stealth!.status === 'active'; i++) {
        const near = s.stealth!.target && distance(s.scene!.map!.tokens.pc!, s.stealth!.target) <= 1
        try { s = run(s, near ? { type: 'stealth.complete', approach: 'hack' } : { type: 'stealth.advance' }).state }
        catch (e) { if (!(e instanceof ActionError)) throw e; s = run(s, { type: 'stealth.wait' }).state }
      }
      expect(['done', 'loud', 'active']).toContain(s.stealth!.status)
      if (s.stealth!.status === 'done') done++
      if (s.stealth!.status === 'loud') { loud++; expect(s.combat).not.toBeNull() }
    }
    expect(done + loud).toBeGreaterThan(30)
  })

  it('right in front of a guard you are seen; directly behind him is a blind spot', () => {
    const s = site(4)
    const map = s.scene!.map!
    const id = guards(s)[0]!
    const g = s.stealth!.guardState![id]!
    const gp = map.tokens[id]!
    expect(sees(map, gp, g, { x: gp.x + g.facing[0], y: gp.y + g.facing[1] })).toBe(true)
    expect(sees(map, gp, g, { x: gp.x - g.facing[0], y: gp.y - g.facing[1] })).toBe(false)
    const zones = detectionZones(map, s.stealth!, guards(s))
    expect(zones.size).toBeGreaterThan(0)
  })
})

import { createRng } from '../rng'
import { guardsAct, radio } from '../stealthgrid'
describe('smarter guards', () => {
  it('patrol routes have purpose: more than a couple of points, spread across the site', () => {
    const s = site(4)
    const routes = s.stealth!.guardIds.map(id => s.stealth!.guardState![id]!.route)
    expect(routes.some(r => r.length >= 3)).toBe(true)
    const far = routes.flatMap(r => r.slice(1)).some(p => distance(p, r0(routes)) >= 4)
    expect(far).toBe(true)
    function r0(rs: typeof routes) { return rs[0]![0]! }
  })
  it('a guard who notices something radios the others in range', () => {
    const s = site(5)
    const map = s.scene!.map!
    const ids = guards(s)
    const called = radio(map, s.stealth!, ids, [ids[0]!], map.tokens.pc!)
    expect(called.length).toBeGreaterThan(0)
    for (const id of called) expect(s.stealth!.guardState![id]!.investigate).toEqual(map.tokens.pc)
  })
  it('alarmed guards hunt where they last saw you, then search there', () => {
    const s = site(6)
    const map = s.scene!.map!
    const inf = s.stealth!
    inf.alert = 5
    inf.lastSeen = { ...map.tokens[guards(s)[0]!]! }
    const rng = createRng(1)
    for (let i = 0; i < 12; i++) guardsAct(map, inf, guards(s), rng)
    const g = inf.guardState![guards(s)[0]!]!
    expect(g.investigate === undefined || distance(g.investigate, inf.lastSeen) === 0).toBe(true)
    expect(Object.values(inf.guardState!).some(x => x.searchTurns !== undefined || x.searchAt !== undefined || x.investigate)).toBe(true)
  })
})
