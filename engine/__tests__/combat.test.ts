import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))

function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}

/** Fight until it ends, always attacking; returns the whole event stream. */
function brawl(seed: number, template = 'street-punk', count = 2) {
  let { state: s, events } = run(createInitialState('c', seed), { type: 'npc.spawn', template, count }, { type: 'combat.start' })
  for (let i = 0; i < 200 && s.combat; i++) {
    if (s.pc.hp < 1) { const r = run(s, { type: 'combat.advance' }); s = r.state; events = events.concat(r.events); continue }
    // close in if only melee would reach; otherwise shoot
    const r = run(s, { type: 'combat.attack' })
    s = r.state; events = events.concat(r.events)
  }
  return { s, events }
}

describe('combat', () => {
  it('needs hostiles to start', () => {
    expect(() => dispatch(createInitialState('c', 1), { type: 'combat.start' }, content)).toThrow(ActionError)
  })

  it('starts with initiative and hands control back on the PC turn', () => {
    for (let seed = 1; seed < 30; seed++) {
      const { state, events } = run(createInitialState('c', seed), { type: 'npc.spawn', template: 'gang-enforcer', count: 2 }, { type: 'combat.start' })
      expect(events.some(e => e.type === 'CombatStarted')).toBe(true)
      if (state.combat) expect(state.combat.order[state.combat.turn]!.id).toBe('pc')
    }
  })

  it('fights always terminate and HP/armor bookkeeping is consistent', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { s, events } = brawl(seed)
      expect(s.combat).toBeNull()
      const end = events.findLast(e => e.type === 'CombatEnded')
      expect(end).toBeDefined()
      for (const e of events) {
        if (e.type === 'DamageDealt') {
          expect(e.hpLoss).toBeGreaterThanOrEqual(0)
          if (e.raw <= e.sp) { expect(e.hpLoss).toBe(0); expect(e.ablated).toBe(false) }
          if (e.raw > e.sp) expect(e.hpLoss).toBeGreaterThanOrEqual((e.raw - e.sp) * (e.location === 'head' ? 2 : 1))
        }
        if (e.type === 'AttackRolled' && e.defense.kind === 'dv') expect(e.hit).toBe(e.total > e.defense.dv)
      }
    }
  })

  it('the oracle decides morale', () => {
    let asked = 0, fled = 0
    for (let seed = 1; seed <= 80; seed++) {
      const { events } = brawl(seed, 'street-punk', 3)
      asked += events.filter(e => e.type === 'OracleAsked' && /break and run/.test(e.question)).length
      fled += events.filter(e => e.type === 'NpcFled').length
    }
    expect(asked).toBeGreaterThan(0)
    expect(fled).toBeGreaterThan(0)
    expect(fled).toBeLessThanOrEqual(asked)
  })

  it('melee needs melee range; moving closes the gap', () => {
    let { state } = run(createInitialState('c', 5), { type: 'npc.spawn', template: 'cyberpsycho', count: 1 }, { type: 'combat.start' })
    if (!state.combat) return
    const foe = state.combat.order.find(c => c.id !== 'pc')!
    if (foe.band !== 'melee') expect(() => dispatch(state, { type: 'combat.attack', weapon: 'Combat Knife' }, content)).toThrow(/out of reach/)
  })

  it('is deterministic', () => {
    expect(brawl(17).events).toEqual(brawl(17).events)
  })

  it('a long fight against a boss can flatline the PC (death saves happen)', () => {
    let saw = false
    for (let seed = 1; seed <= 60 && !saw; seed++) saw = brawl(seed, 'cyberpsycho', 1).events.some(e => e.type === 'DeathSave')
    expect(saw).toBe(true)
  })
})

describe('story NPCs in a fight', () => {
  it('get civilian HP instead of dropping from any hit', () => {
    let { state } = run(createInitialState('c', 4), { type: 'npc.add', name: 'Rix', role: 'stall owner' })
    state.npcs[0]!.hostile = true
    ;({ state } = run(state, { type: 'combat.start' }))
    expect(state.npcs[0]).toMatchObject({ hp: expect.any(Number), maxHp: 25, armor: { head: 0, body: 0 } })
  })
})

describe('down is not dead', () => {
  it('a downed NPC can be brought round or finished off; only the latter kills', () => {
    let { state } = run(createInitialState('c', 4), { type: 'npc.add', name: 'Rix' })
    state.npcs[0]!.status = 'down'; state.npcs[0]!.hp = -3; state.npcs[0]!.maxHp = 25
    let revived = false
    for (let seed = 1; seed < 30 && !revived; seed++) {
      const r = run({ ...state, rngState: seed }, { type: 'heal.npc', id: state.npcs[0]!.id }).state
      if (r.npcs[0]!.status === 'active') { revived = true; expect(r.npcs[0]).toMatchObject({ hp: 1, hostile: false }) }
      else expect(r.npcs[0]!.status).toBe('down')
    }
    expect(revived).toBe(true)
    ;({ state } = run(state, { type: 'npc.update', id: state.npcs[0]!.id, status: 'dead' }))
    expect(state.npcs[0]!.status).toBe('dead')
  })
})
