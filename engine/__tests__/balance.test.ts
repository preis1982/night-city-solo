import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadContent } from '../content/load-node'
import { checkOdds, fightStats, STANDARD_MATCHUPS } from '../sim/balance'

const content = loadContent(fileURLToPath(new URL('../../content', import.meta.url)))
const m = (label: string) => STANDARD_MATCHUPS.find(x => x.label === label)!

// Broad bands only: these catch a change that wrecks the feel of fights, not small tuning moves.
describe('balance bands (careful player, 120 fights each)', () => {
  it('street trash is beatable, bosses are not a coin flip', () => {
    expect(fightStats(m('1 street punk'), 120, content).win).toBeGreaterThan(0.95)
    expect(fightStats(m('3 street punks'), 120, content).win).toBeGreaterThan(0.8)
    const lt = fightStats(m('lieutenant + 2 punks'), 120, content).win
    expect(lt).toBeGreaterThan(0.3)
    expect(lt).toBeLessThan(0.8)
    expect(fightStats(m('cyberpsycho (boss)'), 120, content).win).toBeLessThan(0.35)
  })
  it('fights end in a reasonable number of rounds', () => {
    for (const x of STANDARD_MATCHUPS) expect(fightStats(x, 40, content).avgRounds, x.label).toBeLessThan(25)
  })
  it('check odds climb with skill', () => {
    const lo = checkOdds(10, 4000), hi = checkOdds(14, 4000)
    expect(hi['professional 17']!).toBeGreaterThan(lo['professional 17']! + 0.3)
  })
})

import { buildCharacter, suggestedBuild } from '../chargen'
import { ROLES } from '../roles'
describe('every role can survive solo play (encounter scaling + kits)', () => {
  it('each starting role wins most street fights and a fair share of guard fights', () => {
    for (const r of ROLES) {
      const pc = buildCharacter(suggestedBuild(r.id, 'X'), content)
      const as = (label: string) => ({ ...m(label), pc: (p: object) => Object.assign(p, structuredClone(pc)) })
      expect(fightStats(as('3 street punks'), 80, content).win, `${r.id} vs 3 punks`).toBeGreaterThan(0.75)
      expect(fightStats(as('2 corp security'), 80, content).win, `${r.id} vs 2 guards`).toBeGreaterThan(0.35)
    }
  })
})
