import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { ActionError, dispatch, type Action } from '../dispatch'
import { effectiveEmp, humanityCeiling } from '../cyber'
import { pcPenalty } from '../healing'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
function run(s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}
const rich = () => { const s = createInitialState('c', 1); s.pc.eddies = 20_000; return s }

describe('cyberware', () => {
  it('catalog loads; implants cannot be bought like groceries', () => {
    expect(content.errors).toEqual([])
    expect([...content.items.values()].filter(i => i.item.kind === 'cyberware').length).toBeGreaterThanOrEqual(8)
    expect(() => dispatch(rich(), { type: 'item.buy', itemId: 'cw-dermal-mesh', qty: 1 }, content)).toThrow(/ripperdoc/)
  })

  it('installing costs money and Humanity and applies its effect', () => {
    const { state, events } = run(rich(), { type: 'cyber.install', itemId: 'cw-dermal-mesh' }, { type: 'cyber.install', itemId: 'cw-arm-blades' })
    expect(state.pc.eddies).toBe(20_000 - 1800 - 1100)
    expect(state.pc.armor.body).toBe(11 + 3)
    expect(state.pc.armorMax!.body).toBe(11 + 3)
    expect(state.pc.weapons.some(w => w.name === 'Arm Blades')).toBe(true)
    const lost = events.filter(e => e.type === 'CyberInstalled').reduce((n, e) => n + (e as { humanityLoss: number }).humanityLoss, 0)
    expect(state.pc.humanity).toBe(50 - lost)
    expect(() => dispatch(state, { type: 'cyber.install', itemId: 'cw-dermal-mesh' }, content)).toThrow(/already installed/)
  })

  it('implant skill bonuses apply to checks (best of gear/chrome, plus role)', () => {
    const s = run(rich(), { type: 'cyber.install', itemId: 'cw-night-optics' }).state
    const e = dispatch(s, { type: 'check', skill: 'Perception', difficulty: 'difficult' }, content).events.find(x => x.type === 'CheckRolled')!
    expect(e).toMatchObject({ bonus: 2, bonusFrom: 'Night Optics' })
  })

  it('losing Humanity lowers effective EMP and crosses thresholds', () => {
    const s = rich(); s.pc.humanity = 25
    expect(effectiveEmp(s)).toBe(2)
    let crossed = false
    for (let seed = 1; seed < 30 && !crossed; seed++) {
      const r = run({ ...structuredClone(s), rngState: seed }, { type: 'cyber.install', itemId: 'cw-pain-gate' })
      crossed = r.events.some(e => e.type === 'HumanityThreshold' && e.state === 'edge')
    }
    expect(crossed).toBe(true)
    const check = dispatch(s, { type: 'check', skill: 'Human Perception', difficulty: 'difficult' }, content).events.find(x => x.type === 'CheckRolled')!
    expect(check).toMatchObject({ stat: 'EMP', statValue: 2 })
  })

  it('pain gate removes the seriously-wounded penalty', () => {
    const s = run(rich(), { type: 'cyber.install', itemId: 'cw-pain-gate' }).state
    s.pc.hp = 5
    expect(pcPenalty(s, content).penalty).toBe(0)
    expect(pcPenalty(s).penalty).toBe(2) // without content the implant isn't known: plain rules
  })

  it('therapy restores Humanity up to the ceiling, for a price; not affordable = refused', () => {
    let s = run(rich(), { type: 'cyber.install', itemId: 'cw-reflex-wire' }).state
    s.pc.humanity = 10
    ;({ state: s } = run(s, { type: 'rest', days: 30, therapy: true }))
    expect(s.pc.humanity).toBe(humanityCeiling(s))
    expect(humanityCeiling(s)).toBe(50 - 2)
    const poor = createInitialState('c', 1)
    expect(() => dispatch(poor, { type: 'rest', days: 5, therapy: true }, content)).toThrow(ActionError)
  })
})
