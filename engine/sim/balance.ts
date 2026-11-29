// Balance harness: plays thousands of games with the real engine and reports how the house rules behave.
// Not a test of correctness (the unit tests do that) but of feel: who wins, how long fights take, how often you die.
import type { ContentRegistry } from '../content/registry'
import { dispatch, type Action } from '../dispatch'
import { createInitialState } from '../state'
import { createRng } from '../rng'
import { ammoFor, isGun, loadedOf } from '../combat2'
import { DIFFICULTY_DV, type GameState, type PlayerCharacter } from '../types'

export interface FightStats {
  label: string
  runs: number
  /** player won (all foes down, dead or fled) */
  win: number
  /** player went below 1 HP at some point */
  downed: number
  /** player lost the fight (taken out or killed) */
  lost: number
  /** player died (failed a death save) */
  died: number
  avgRounds: number
  /** HP left as a fraction of max, over wins */
  avgHpLeft: number
}

export interface Matchup { label: string, foes: { template: string, count: number }[], pc?: (pc: PlayerCharacter) => void }

export type Policy = 'naive' | 'smart'

const nearestBand = (s: GameState) => {
  const order = ['melee', 'close', 'medium', 'far']
  const bands = (s.combat?.order ?? []).filter(c => c.id !== 'pc' && s.npcs.find(n => n.id === c.id)?.status === 'active').map(c => order.indexOf(c.band))
  return order[Math.min(...bands, 3)] ?? 'far'
}

/**
 * Plays one fight. 'naive' just shoots the nearest foe; 'smart' plays like a careful player:
 * gets into cover first, uses a med kit when low, and otherwise shoots the nearest foe.
 */
export function simulateFight(m: Matchup, seed: number, content: ContentRegistry, policy: Policy = 'smart') {
  let s = createInitialState('sim', seed)
  m.pc?.(s.pc)
  // measure the honest worst case: today's last chance is already used
  s.pc.lastChanceDate = s.date
  for (const f of m.foes) s = dispatch(s, { type: 'npc.spawn', template: f.template, count: f.count }, content).state
  s = dispatch(s, { type: 'combat.start' }, content).state
  let downed = false, healed = 0, outcome = 'ended', rounds = 1
  for (let i = 0; i < 400 && s.combat; i++) {
    let a: Action = { type: 'combat.attack', aim: 'body' }
    const pcC = s.combat.order.find(c => c.id === 'pc')
    const kit = (s.pc.inventory ?? []).find(x => (x.itemId === 'med-kit' || x.itemId === 'trauma-pack') && x.qty > 0)
    const best = s.pc.weapons.filter(isGun).sort((x, y) => (y.loaded ?? 99) - (x.loaded ?? 99))[0]
    const emptyGuns = s.pc.weapons.filter(isGun).every(w => loadedOf(w) <= 0)
    const hasAmmo = !!best && (s.pc.inventory ?? []).some(i => i.qty > 0 && ammoFor(best).includes(i.itemId ?? ''))
    if (s.pc.hp < 1) a = { type: 'combat.advance' }
    else if (emptyGuns && hasAmmo) a = { type: 'combat.reload' }
    else if (policy === 'smart' && nearestBand(s) === 'far' && s.pc.weapons.filter(isGun).every(w => w.class !== 'rifle')) a = { type: 'combat.move', direction: 'closer' }
    else if (emptyGuns && nearestBand(s) !== 'melee') a = { type: 'combat.move', direction: 'closer' }
    else if (policy === 'smart' && pcC && !pcC.cover && s.combat.round === 1) a = { type: 'combat.cover' }
    else if (policy === 'smart' && healed < 2 && kit && s.pc.hp < s.pc.maxHp / 3) { a = { type: 'item.use', invId: kit.id }; healed++ }
    let r
    try { r = dispatch(s, a, content) }
    catch { r = dispatch(s, { type: 'combat.advance' }, content) }
    s = r.state
    for (const e of r.events) {
      if (e.type === 'CombatEnded') outcome = e.outcome
      if (e.type === 'TurnStarted') rounds = Math.max(rounds, e.round)
      if (e.type === 'DamageDealt' && e.target === 'pc' && e.hpAfter < 1) downed = true
    }
  }
  return { win: outcome === 'victory' || outcome === 'fled', downed, lost: outcome === 'defeat', died: (s.pc.deathSaves ?? 0) < 0, rounds, hpLeft: Math.max(0, s.pc.hp) / s.pc.maxHp }
}

export function fightStats(m: Matchup, runs: number, content: ContentRegistry, policy: Policy = 'smart', seed0 = 1): FightStats {
  let win = 0, downed = 0, died = 0, lost = 0, rounds = 0, hp = 0
  for (let i = 0; i < runs; i++) {
    const r = simulateFight(m, seed0 + i * 7919, content, policy)
    if (r.win) { win++; hp += r.hpLeft }
    if (r.downed) downed++
    if (r.died) died++
    if (r.lost) lost++
    rounds += r.rounds
  }
  return { label: m.label, runs, win: win / runs, downed: downed / runs, lost: lost / runs, died: died / runs, avgRounds: rounds / runs, avgHpLeft: win ? hp / win : 0 }
}

/** Probability that STAT+SKILL (base) + d10 (exploding 10, imploding 1) beats each DV. Exact enough with 20k samples. */
export function checkOdds(base: number, samples = 20000, seed = 1) {
  const rng = createRng(seed)
  const d10 = () => rng.die(10)
  const out: Record<string, number> = {}
  for (const [name, dv] of Object.entries(DIFFICULTY_DV)) {
    let ok = 0
    for (let i = 0; i < samples; i++) {
      let r = d10()
      if (r === 10) r += d10()
      else if (r === 1) r -= d10()
      if (base + r > dv) ok++
    }
    out[`${name} ${dv}`] = ok / samples
  }
  return out
}

export const STANDARD_MATCHUPS: Matchup[] = [
  { label: '1 street punk', foes: [{ template: 'street-punk', count: 1 }] },
  { label: '3 street punks', foes: [{ template: 'street-punk', count: 3 }] },
  { label: '2 gang enforcers', foes: [{ template: 'gang-enforcer', count: 2 }] },
  { label: '2 corp security', foes: [{ template: 'corp-security', count: 2 }] },
  { label: 'lieutenant + 2 punks', foes: [{ template: 'gang-lieutenant', count: 1 }, { template: 'street-punk', count: 2 }] },
  { label: 'chrome merc (miniboss)', foes: [{ template: 'chrome-merc', count: 1 }] },
  { label: 'cyberpsycho (boss)', foes: [{ template: 'cyberpsycho', count: 1 }] },
  { label: '2 beat cops', foes: [{ template: 'beat-cop', count: 2 }] },
  { label: '2 chrome-heads', foes: [{ template: 'chrome-head', count: 2 }] },
  { label: '2 security drones', foes: [{ template: 'security-drone', count: 2 }] },
  { label: 'tactical officer + beat cop', foes: [{ template: 'swat-officer', count: 1 }, { template: 'beat-cop', count: 1 }] },
  { label: 'gang boss (miniboss)', foes: [{ template: 'gang-boss', count: 1 }] },
  { label: 'heavy drone (miniboss)', foes: [{ template: 'heavy-drone', count: 1 }] },
  { label: 'black-ops (boss), geared', foes: [{ template: 'black-ops', count: 1 }], pc: geared },
  { label: 'merc, geared-up Nyx', foes: [{ template: 'chrome-merc', count: 1 }], pc: geared },
  { label: 'cyberpsycho, geared-up Nyx', foes: [{ template: 'cyberpsycho', count: 1 }], pc: geared },
]

/** A Solo a few gigs in: carbine, street armor set, an extra trauma pack. */
function geared(pc: PlayerCharacter) {
  pc.weapons.unshift({ name: 'Carbine', skill: 'Shoulder Arms', damage: '5d6', rof: 1, class: 'rifle' })
  pc.skills.find(k => k.name === 'Shoulder Arms')!.level = 6
  pc.armor = { head: 9, body: 11 }
  pc.armorMax = { ...pc.armor }
  pc.inventory!.push({ id: 'sim-trauma', itemId: 'trauma-pack', name: 'Trauma Pack', kind: 'consumable', qty: 1, equipped: false })
}
