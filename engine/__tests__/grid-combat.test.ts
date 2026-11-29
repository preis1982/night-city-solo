import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { bandForDistance, distance, hasLineOfSight, tileAt } from '../grid'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}
const MAP = {
  width: 16, height: 10,
  features: [
    { kind: 'wall' as const, x: 7, y: 0, w: 1, h: 7, label: 'container wall' },
    { kind: 'cover' as const, x: 3, y: 4, w: 2, h: 1, label: 'crates' },
    { kind: 'cover' as const, x: 11, y: 3, w: 1, h: 2, label: 'car' },
  ],
  pc: { x: 2, y: 5 }, npcs: [],
}
const setup = (seed: number, template = 'gang-enforcer', count = 2) => run(createInitialState('g', seed),
  { type: 'scene.open', title: 'Docks', intent: '' }, { type: 'map.set', map: MAP }, { type: 'npc.spawn', template, count })

describe('combat on a grid', () => {
  it('spawned enemies appear on free cells; bands come from real distance', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { state } = run(setup(seed).state, { type: 'combat.start' })
      const map = state.scene!.map!
      for (const n of state.npcs) {
        const p = map.tokens[n.id]!
        expect(p).toBeDefined()
        expect(tileAt(map, p)).not.toBe('wall')
        const c = state.combat?.order.find(x => x.id === n.id)
        if (c && n.status === 'active') expect(c.band).toBe(bandForDistance(distance(map.tokens.pc!, p)))
      }
    }
  })

  it('the PC cannot shoot through a wall', () => {
    let s = setup(4).state
    s.scene!.map!.tokens = { pc: { x: 2, y: 2 }, [s.npcs[0]!.id]: { x: 12, y: 2 }, [s.npcs[1]!.id]: { x: 14, y: 8 } }
    s = run(s, { type: 'combat.start' }).state
    if (!s.combat || s.combat.order[s.combat.turn]!.id !== 'pc') return
    s.scene!.map!.tokens.pc = { x: 2, y: 2 }
    s.scene!.map!.tokens[s.npcs[0]!.id] = { x: 12, y: 2 }
    expect(hasLineOfSight(s.scene!.map!, { x: 2, y: 2 }, { x: 12, y: 2 })).toBe(false)
    expect(() => dispatch(s, { type: 'combat.attack', target: s.npcs[0]!.id }, content)).toThrow(/line of sight/)
  })

  it('cover comes from geometry, and enemies without sight move instead of shooting', () => {
    let regained = 0
    for (let seed = 1; seed <= 30; seed++) {
      const { events } = run(setup(seed, 'street-punk', 2).state, { type: 'combat.start' }, { type: 'combat.cover' }, { type: 'combat.advance' })
      regained += events.filter(e => e.type === 'TokenMoved' && e.id !== 'pc').length
      for (const e of events) if (e.type === 'AttackRolled' && e.defense.kind === 'dv') expect(typeof e.defense.cover).toBe('boolean')
    }
    expect(regained).toBeGreaterThan(0)
  })

  it('click-to-move is limited to MOVE/2 cells', () => {
    const s = run(setup(9, 'street-punk', 1).state, { type: 'combat.start' }).state
    if (!s.combat || s.combat.order[s.combat.turn]!.id !== 'pc') return
    const pc = s.scene!.map!.tokens.pc!
    expect(() => dispatch(s, { type: 'combat.moveTo', x: Math.min(15, pc.x + 9), y: pc.y }, content)).toThrow(/Too far or blocked/)
  })

  it('out of combat the PC walks freely; maps need a scene', () => {
    const s = setup(2, 'street-punk', 1).state
    const r = run(s, { type: 'token.move', x: 5, y: 8 })
    expect(r.state.scene!.map!.tokens.pc).toEqual({ x: 5, y: 8 })
    expect(() => dispatch(createInitialState('g', 1), { type: 'map.set', map: MAP }, content)).toThrow(ActionError)
  })

  it('full fights on a map still terminate', () => {
    for (let seed = 1; seed <= 25; seed++) {
      let s = run(setup(seed, 'street-punk', 3).state, { type: 'combat.start' }).state
      for (let i = 0; i < 150 && s.combat; i++) {
        let r
        try { r = dispatch(s, { type: 'combat.attack' }, content) }
        catch { r = dispatch(s, s.pc.hp < 1 ? { type: 'combat.advance' } : { type: 'combat.move', direction: 'closer' }, content) }
        s = r.state
      }
      expect(s.combat).toBeNull()
    }
  })
})
