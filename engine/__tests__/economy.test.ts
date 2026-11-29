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
const fresh = () => createInitialState('e', 1)
const inv = (s: GameState, name: string) => s.pc.inventory!.find(i => i.name === name)

describe('economy', () => {
  it('catalog loads cleanly and the starter kit is in the bag', () => {
    expect(content.errors).toEqual([])
    expect(content.items.size).toBeGreaterThan(20)
    expect(fresh().pc).toMatchObject({ eddies: 500, lifestyle: { rent: 500 } })
    expect(inv(fresh(), 'Med Kit')!.qty).toBe(1)
  })

  it('buying costs money, stacks items, and weapons go to the weapon list', () => {
    const { state, events } = run(fresh(), { type: 'item.buy', itemId: 'stim', qty: 2 }, { type: 'item.buy', itemId: 'stim', qty: 1 }, { type: 'item.buy', itemId: 'monoknife', qty: 1 })
    expect(state.pc.eddies).toBe(500 - 180 - 120)
    expect(inv(state, 'Combat Stim')!.qty).toBe(3)
    expect(state.pc.weapons.some(w => w.name === 'Mono-edge Knife')).toBe(true)
    expect(events.filter(e => e.type === 'MoneyChanged')).toHaveLength(3)
  })

  it('refuses what you cannot afford, and shopping mid-fight', () => {
    expect(() => dispatch(fresh(), { type: 'item.buy', itemId: 'armor-tactical', qty: 1 }, content)).toThrow(/Not enough eddies/)
    const { state } = run(fresh(), { type: 'npc.spawn', template: 'street-punk', count: 1 }, { type: 'combat.start' })
    if (state.combat) expect(() => dispatch(state, { type: 'item.buy', itemId: 'stim', qty: 1 }, content)).toThrow(/fight/)
  })

  it('selling pays half', () => {
    const s = run(fresh(), { type: 'item.gain', itemId: 'corp-keycard', name: 'Corp Keycard', qty: 1 }).state
    const { state } = run(s, { type: 'item.sell', invId: inv(s, 'Corp Keycard')!.id, qty: 1 })
    expect(state.pc.eddies).toBe(500 + 75)
    expect(inv(state, 'Corp Keycard')).toBeUndefined()
  })

  it('consumables heal and are used up', () => {
    const s = fresh(); s.pc.hp = 10
    const { state } = run(s, { type: 'item.use', invId: 'start-medkit' })
    expect(state.pc.hp).toBeGreaterThan(10)
    expect(inv(state, 'Med Kit')).toBeUndefined()
  })

  it('wearing armor replaces SP and resets the repair baseline', () => {
    const s = run(fresh(), { type: 'item.gain', itemId: 'armor-tactical', name: 'Tactical Plate Rig' }).state
    const { state } = run(s, { type: 'item.equip', invId: inv(s, 'Tactical Plate Rig')!.id })
    expect(state.pc.armor).toEqual({ head: 12, body: 13 })
    expect(state.pc.armorMax).toEqual({ head: 12, body: 13 })
  })

  it('carried gear adds to the matching skill check', () => {
    const s = run(fresh(), { type: 'item.gain', itemId: 'lockpick-set', name: 'Lockpick Set' }).state
    const e = dispatch(s, { type: 'check', skill: 'Pick Lock', difficulty: 'difficult' }, content).events[0]!
    if (e.type !== 'CheckRolled') throw new Error()
    expect(e).toMatchObject({ bonus: 2, bonusFrom: 'Lockpick Set' })
    expect(e.total).toBe(5 + 0 + 2 + e.d10)
  })

  it('loot tables pay out real eddies and items', () => {
    let money = 0, items = 0
    for (let seed = 1; seed < 40; seed++) {
      const { events } = run({ ...fresh(), rngState: seed }, { type: 'table.roll', tableId: 'street.pockets' })
      money += events.filter(e => e.type === 'MoneyChanged').length
      items += events.filter(e => e.type === 'ItemGained').length
    }
    expect(money).toBeGreaterThan(0)
    expect(items).toBeGreaterThan(0)
  })

  it('rent comes due on the 1st; short = debt warning', () => {
    const s = fresh(); s.date = '2045-01-28'
    const { state, events } = run(s, { type: 'rest', days: 5 })
    expect(state.pc.eddies).toBe(0)
    expect(events.some(e => e.type === 'MoneyChanged' && /rent for 2045-02/.test(e.reason))).toBe(true)
    const broke = { ...state, date: '2045-02-25' }
    const r2 = run(broke, { type: 'rest', days: 10 })
    expect(r2.state.pc.eddies).toBe(-500)
    expect(r2.events.some(e => e.type === 'DebtWarning')).toBe(true)
  })

  it('the clinic costs money, heals double and treats injuries; repairs cost per SP', () => {
    const s = fresh(); s.pc.hp = 5; s.pc.armor = { head: 9, body: 8 }
    s.pc.injuries = [{ id: 'i1', name: 'Broken ribs', treated: false, sinceDate: '2045-01-01' }]
    const { state } = run(s, { type: 'rest', days: 2, clinic: true, repairArmor: true })
    expect(state.pc.eddies).toBe(500 - 300 - (2 + 3) * 20)
    expect(state.pc.hp).toBe(5 + 2 * 6 * 2)
    expect(state.pc.injuries![0]).toMatchObject({ name: 'Broken ribs', treated: true }) // treated; fades after 3+ days of rest
    expect(state.pc.armor).toEqual({ head: 11, body: 11 })
    expect(() => dispatch(fresh(), { type: 'rest', days: 10, clinic: true }, content)).toThrow(ActionError)
  })
})

describe('where you can shop', () => {
  const at = (vendor?: 'general' | 'ripperdoc' | 'both') => {
    let { state } = run(createInitialState('e', 1), { type: 'location.add', name: 'Somewhere', enter: true })
    if (vendor) ({ state } = run(state, { type: 'location.vendor', id: state.locations[0]!.id, vendor }))
    state.pc.eddies = 20_000
    return state
  }
  it('no vendor at the current place: no buying, no selling', () => {
    expect(() => dispatch(at(), { type: 'item.buy', itemId: 'stim', qty: 1 }, content)).toThrow(/Nobody sells/)
    expect(() => dispatch(at(), { type: 'item.sell', invId: 'start-medkit', qty: 1 }, content)).toThrow(/Nobody sells/)
  })
  it('a general vendor sells gear but does not install chrome', () => {
    expect(run(at('general'), { type: 'item.buy', itemId: 'stim', qty: 1 }).state.pc.inventory!.some(i => i.name === 'Combat Stim')).toBe(true)
    expect(() => dispatch(at('general'), { type: 'cyber.install', itemId: 'cw-night-optics' }, content)).toThrow(/ripperdoc/)
  })
  it('a ripperdoc installs chrome and sells medical supplies, not guns', () => {
    expect(run(at('ripperdoc'), { type: 'cyber.install', itemId: 'cw-night-optics' }).state.pc.cyberware).toHaveLength(1)
    expect(run(at('ripperdoc'), { type: 'item.buy', itemId: 'med-kit', qty: 1 }).state.pc.inventory!.filter(i => i.name === 'Med Kit').length).toBe(1)
    expect(() => dispatch(at('ripperdoc'), { type: 'item.buy', itemId: 'sidearm-heavy', qty: 1 }, content)).toThrow()
  })
  it('never while sneaking; campaigns without places shop anywhere', () => {
    const s = at('both')
    s.stealth = { objective: 'x', security: 'lax', stages: [{ title: 'a', description: '' }, { title: 'b', description: '' }], guards: 0, cameras: false, guardTemplate: 'corp-security', stage: 0, alert: 0, camerasDown: true, status: 'active', guardIds: [], attempts: 0 }
    expect(() => dispatch(s, { type: 'item.buy', itemId: 'stim', qty: 1 }, content)).toThrow(/sneaking/)
    expect(() => run(createInitialState('e', 1), { type: 'item.buy', itemId: 'stim', qty: 1 })).not.toThrow()
  })
})
