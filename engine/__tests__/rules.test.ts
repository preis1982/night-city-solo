import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { buildCharacter, skillCostOf, suggestedBuild, validateCharacter } from '../chargen'
import { dispatch, type Action } from '../dispatch'
import { DEFAULT_RULES, formula, setRules } from '../rules'
import { skillCost } from '../roles'
import { createInitialState } from '../state'
import type { GameEvent, GameState } from '../types'

const dir = fileURLToPath(new URL('../../content', import.meta.url))
/** Core content plus a private-style pack that overrides some rules. */
function withRules(rules: Record<string, unknown>) {
  const c = loadContent(dir)
  const pack = c.addPack({ id: 'my-book', name: 'My book', priority: 100 }, 'test')!
  c.addFile(pack, { rules }, 'test')
  return c
}
function run(content: ReturnType<typeof loadContent>, s: GameState, ...actions: Action[]) {
  const events: GameEvent[] = []
  for (const a of actions) { const r = dispatch(s, a, content); s = r.state; events.push(...r.events) }
  return { state: s, events }
}
afterEach(() => setRules(DEFAULT_RULES))

describe('the rules layer', () => {
  it('the house rules are the defaults', () => {
    const c = loadContent(dir)
    expect(c.rules.combat.coverBonus).toBe(3)
    expect(c.rules.skills.list.length).toBeGreaterThan(50)
  })
  it('formulas are arithmetic only', () => {
    expect(formula('10 + 5 * ceil((BODY + WILL) / 2)', { BODY: 7, WILL: 4 })).toBe(40)
    expect(() => formula('constructor', {})).toThrow()
    expect(() => formula('1; 2', {})).toThrow()
  })
  it('a bad override is reported and the house rules stay', () => {
    const c = withRules({ derived: { hp: 'BODY * banana' } })
    expect(c.rules).toBe(DEFAULT_RULES)
    expect(c.errors.join()).toMatch(/banana/)
  })
  it('overrides change play: cover bonus, HP formula, creation points', () => {
    const c = withRules({ combat: { coverBonus: 5 }, derived: { hp: 'BODY * 5 + 10' }, stats: { creation: { points: 62 } } })
    const s = run(c, createInitialState('r', 1), { type: 'npc.spawn', template: 'street-punk', count: 1 }).state
    expect(c.rules.combat.coverBonus).toBe(5)
    const ch = suggestedBuild('solo', 'X')
    expect(ch.stats.BODY * 5 + 10).toBe(buildCharacter(ch, c).maxHp)
    expect(validateCharacter(suggestedBuild('solo'))).toEqual([])
    expect(Object.values(suggestedBuild('solo').stats).reduce((a, b) => a + b, 0)).toBe(62)
    void s
  })
  it('a custom skill list with a double-cost skill', () => {
    const c = withRules({ skills: { list: [
      { name: 'Handgun', stat: 'REF' }, { name: 'Stealth', stat: 'DEX' }, { name: 'Athletics', stat: 'DEX' },
      { name: 'Perception', stat: 'INT' }, { name: 'Interface', stat: 'INT', cost: 2 }, { name: 'Hovercraft', stat: 'REF' },
    ] } })
    run(c, createInitialState('r', 1), { type: 'chaos.set', value: 5 })
    expect(skillCostOf('Interface', 4)).toBe(8)
    expect(skillCost(4, 'Interface')).toBe(80)
    expect(skillCost(4, 'Handgun')).toBe(40)
    const r = run(c, createInitialState('r', 2), { type: 'check', skill: 'Hovercraft', dv: 10 })
    expect(r.events.find(e => e.type === 'CheckRolled')).toMatchObject({ stat: 'REF' })
  })
  it('combat reads the range table', () => {
    const c = withRules({ combat: { rangeDv: { handgun: { melee: 30, close: 30, medium: 30, far: 30 } }, coverBonus: 0 } })
    let s = createInitialState('r', 3)
    s = run(c, s, { type: 'npc.spawn', template: 'street-punk', count: 1 }, { type: 'combat.start' }).state
    for (let i = 0; i < 5 && s.combat && s.combat.order[s.combat.turn]!.id !== 'pc'; i++) s = run(c, s, { type: 'combat.advance' }).state
    if (!s.combat) return
    const r = run(c, s, { type: 'combat.attack', weapon: 'Heavy Pistol' })
    const atk = r.events.find(e => e.type === 'AttackRolled' && e.attacker === 'pc') as { defense: { kind: string, dv: number } } | undefined
    if (atk?.defense.kind === 'dv') expect(atk.defense.dv).toBeGreaterThanOrEqual(30)
  })
})
