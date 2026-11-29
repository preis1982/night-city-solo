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
