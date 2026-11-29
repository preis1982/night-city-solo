// Healing & downtime: this app's own house rules (tune the numbers here).

import { drugBonus } from './economy'
import { crewAssist } from './allies'
import { isSeriouslyWounded, onRules, R } from './rules'
import { roll, rollD10Exploding } from './dice'
import type { Rng } from './rng'
import { statForSkill } from './skills'
import type { ContentRegistry } from './content/registry'
import { gearBonus } from './economy'
import { consumeLuck, medtechHealBonus, roleSkillBonus } from './roles'
import { cyberSkillBonus, effectiveEmp, ignoresWoundPenalty } from './cyber'
import { DIFFICULTY_DV, type Difficulty, type GameEvent, type GameState, type Stat } from './types'

export let WOUNDED_CHECK_PENALTY = 2
export let INJURY_PENALTY = 1
export let FIRST_AID_DV: number = DIFFICULTY_DV.everyday
export let FIRST_AID_HEAL = '2d6'
export let STABILIZE_DV: number = DIFFICULTY_DV.everyday
export let SELF_TREAT_PENALTY = 2
export let TREAT_INJURY_DV: number = DIFFICULTY_DV.difficult
/** HP regained per day of rest = BODY × this */
export let REST_HP_PER_BODY = 1
/** treated injuries fade after this many days of rest */
export let INJURY_CLEAR_DAYS = 3
onRules((r) => {
  const h = r.healing
  WOUNDED_CHECK_PENALTY = h.woundedCheckPenalty; FIRST_AID_DV = h.firstAidDv; FIRST_AID_HEAL = h.firstAidHeal; STABILIZE_DV = h.stabilizeDv
  SELF_TREAT_PENALTY = h.selfTreatPenalty; TREAT_INJURY_DV = h.treatInjuryDv; REST_HP_PER_BODY = h.restHpPerBody; INJURY_CLEAR_DAYS = h.injuryClearDays
})

export class HealError extends Error {}

export interface HealCtx {
  s: GameState
  rng: Rng
  events: GameEvent[]
  newId: (prefix: string) => string
  /** for gear bonuses; optional so pure tests can omit it */
  content?: ContentRegistry
}

/** Current penalty on the PC's checks and attacks, with a short reason. */
export function pcPenalty(s: GameState, content?: ContentRegistry): { penalty: number, why: string } {
  const parts: string[] = []
  let penalty = 0
  if (isSeriouslyWounded(s.pc.hp, s.pc.maxHp) && !ignoresWoundPenalty(s, content)) { penalty += WOUNDED_CHECK_PENALTY; parts.push('seriously wounded') }
  const open = (s.pc.injuries ?? []).filter(i => !i.treated)
  if (open.length) { penalty += open.reduce((n, i) => n + (R().combat.critInjuries.find(c => c.name === i.name)?.penalty ?? INJURY_PENALTY), 0); parts.push(`${open.length} untreated injur${open.length > 1 ? 'ies' : 'y'}`) }
  return { penalty, why: parts.join(', ') }
}

/** Roll a PC skill check (shared by the `check` action and healing). Emits CheckRolled. */
export function pcCheck(ctx: HealCtx, skill: string, opts: { stat?: Stat, difficulty?: Difficulty, dv?: number, reason?: string, extraPenalty?: number, extraWhy?: string, ignoreWounds?: boolean }) {
  const pc = ctx.s.pc
  const known = pc.skills.find(k => k.name.toLowerCase() === skill.toLowerCase())
  const stat = known?.stat ?? opts.stat ?? statForSkill(skill)
  if (!stat) throw new HealError(`${pc.name} has no "${skill}" skill; give a stat for an unskilled check`)
  // medical work on a wound ignores that wound's penalty (house rule)
  const { penalty: base, why } = opts.ignoreWounds ? { penalty: 0, why: '' } : pcPenalty(ctx.s, ctx.content)
  const penalty = base + (opts.extraPenalty ?? 0)
  const penaltyWhy = [why, opts.extraWhy].filter(Boolean).join(', ')
  const d = rollD10Exploding(ctx.rng)
  const dv = opts.dv ?? DIFFICULTY_DV[opts.difficulty ?? 'difficult']
  const statValue = stat === 'EMP' ? effectiveEmp(ctx.s) : pc.stats[stat]
  const skillLevel = known?.level ?? 0
  const gear = gearBonus(ctx.s, ctx.content, known?.name ?? skill)
  const role = roleSkillBonus(ctx.s, known?.name ?? skill)
  const chrome = cyberSkillBonus(ctx.s, ctx.content, known?.name ?? skill)
  // gear and chrome don't stack with each other (best one counts); the role bonus stacks
  const kit = chrome.value > gear.value ? chrome : gear
  const bonus = kit.value + role.value
  const bonusFrom = [kit.from, role.from].filter(Boolean).join(' + ') || undefined
  const luck = consumeLuck(ctx.s, ctx.events, `${known?.name ?? skill} check`)
  const drug = drugBonus(ctx.s, known?.name ?? skill)
  const help = crewAssist(ctx.s, ctx.content, known?.name ?? skill)
  const total = statValue + skillLevel - penalty + bonus + drug.value + help.value + luck + d.total
  const e = {
    type: 'CheckRolled' as const, who: pc.name, skill: known?.name ?? skill, stat, statValue, skillLevel,
    penalty: penalty || undefined, penaltyWhy: penalty ? penaltyWhy : undefined,
    bonus: bonus + drug.value + help.value || undefined, bonusFrom: [bonusFrom, drug.from, help.from].filter(Boolean).join(' + ') || undefined, luck: luck || undefined,
    rolls: d.rolls, d10: d.total, total, difficulty: opts.difficulty, dv,
    success: total > dv, margin: total - dv, crit: d.crit, reason: opts.reason,
  }
  ctx.events.push(e)
  return e
}

/** Prefer the better of the two medical skills the PC has. */
function medicalSkill(s: GameState, prefer: 'First Aid' | 'Paramedic') {
  const base = (name: string) => {
    const k = s.pc.skills.find(x => x.name.toLowerCase() === name.toLowerCase())
    return k ? s.pc.stats[k.stat] + k.level : s.pc.stats.TECH
  }
  const other = prefer === 'First Aid' ? 'Paramedic' : 'First Aid'
  return base(other) > base(prefer) ? other : prefer
}

function heal(ctx: HealCtx, amount: number, source: 'first aid' | 'stabilized' | 'rest') {
  const pc = ctx.s.pc
  const before = pc.hp
  pc.hp = Math.min(pc.maxHp, pc.hp + amount)
  ctx.events.push({ type: 'Healed', source, amount: pc.hp - before, hpAfter: pc.hp, maxHp: pc.maxHp })
}

export function addInjury(ctx: HealCtx, name: string) {
  const id = ctx.newId('i')
  ;(ctx.s.pc.injuries ??= []).push({ id, name, treated: false, sinceDate: ctx.s.date })
  ctx.events.push({ type: 'InjuryAdded', id, name })
}

/** First Aid: once per scene, heals 2d6 on a success. `self` = treating yourself. */
export function patchUp(ctx: HealCtx) {
  const pc = ctx.s.pc
  if (pc.hp < 1) throw new HealError(`${pc.name} is dying: stabilize first`)
  if (pc.hp >= pc.maxHp) throw new HealError(`${pc.name} is not hurt`)
  const sceneNo = ctx.s.scene?.no ?? 0
  if (pc.patchedScene === sceneNo) throw new HealError('Already patched up this scene; rest to heal more')
  pc.patchedScene = sceneNo
  const c = pcCheck(ctx, medicalSkill(ctx.s, 'First Aid'), { dv: FIRST_AID_DV, reason: 'patching up wounds', ignoreWounds: true })
  if (c.success) heal(ctx, roll(ctx.rng, FIRST_AID_HEAL).total + medtechHealBonus(ctx.s), 'first aid')
  else if (c.crit === 'failure') {
    pc.hp -= 1
    ctx.events.push({ type: 'Healed', source: 'first aid', amount: -1, hpAfter: pc.hp, maxHp: pc.maxHp })
  }
}

/** Stabilize a dying PC. On yourself it's harder; a failure costs a death save. */
export function stabilize(ctx: HealCtx, self = true) {
  const pc = ctx.s.pc
  if (pc.hp >= 1) throw new HealError(`${pc.name} isn't dying`)
  if ((pc.deathSaves ?? 0) < 0) throw new HealError(`${pc.name} is dead`)
  const c = pcCheck(ctx, medicalSkill(ctx.s, 'Paramedic'), {
    dv: STABILIZE_DV, reason: self ? 'stabilizing yourself' : 'stabilizing', ignoreWounds: true,
    extraPenalty: self ? SELF_TREAT_PENALTY : 0, extraWhy: self ? 'working on yourself' : undefined,
  })
  if (c.success) {
    const amount = 1 - pc.hp
    pc.hp = 1
    pc.deathSaves = 0
    ctx.events.push({ type: 'Healed', source: 'stabilized', amount, hpAfter: 1, maxHp: pc.maxHp })
    return
  }
  // failed: bleed out a little more
  const made = Math.max(0, pc.deathSaves ?? 0)
  const target = pc.stats.BODY - made
  const d = ctx.rng.die(10)
  const survived = d <= target
  ctx.events.push({ type: 'DeathSave', roll: d, target, survived })
  pc.deathSaves = survived ? made + 1 : -1
}

export function treatInjury(ctx: HealCtx, injuryId?: string, self = true) {
  const pc = ctx.s.pc
  const open = (pc.injuries ?? []).filter(i => !i.treated)
  const inj = injuryId ? open.find(i => i.id === injuryId) : open[0]
  if (!inj) throw new HealError(injuryId ? `No untreated injury ${injuryId}` : 'No untreated injuries')
  const c = pcCheck(ctx, medicalSkill(ctx.s, 'Paramedic'), {
    dv: TREAT_INJURY_DV, reason: `treating ${inj.name.toLowerCase()}`, ignoreWounds: true,
    extraPenalty: self ? SELF_TREAT_PENALTY : 0, extraWhy: self ? 'working on yourself' : undefined,
  })
  if (c.success) {
    inj.treated = true
    ctx.events.push({ type: 'InjuryTreated', id: inj.id, name: inj.name })
  }
}

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Downtime: heal BODY per day, optionally get armor repaired, treated injuries fade. */
export function rest(ctx: HealCtx, days: number, repairArmor: boolean) {
  const pc = ctx.s.pc
  if (ctx.s.combat) throw new HealError("You can't rest in the middle of a fight")
  if (pc.hp < 1) throw new HealError(`${pc.name} is dying: stabilize first`)
  const from = ctx.s.date
  ctx.s.date = addDays(from, days)
  const before = pc.hp
  pc.hp = Math.min(pc.maxHp, pc.hp + days * pc.stats.BODY * REST_HP_PER_BODY)
  let armorRepaired = false
  if (repairArmor && pc.armorMax && (pc.armor.head < pc.armorMax.head || pc.armor.body < pc.armorMax.body)) {
    pc.armor = { ...pc.armorMax }
    armorRepaired = true
  }
  const cleared: string[] = []
  if (days >= INJURY_CLEAR_DAYS) {
    pc.injuries = (pc.injuries ?? []).filter((i) => {
      if (i.treated) { cleared.push(i.name); return false }
      return true
    })
  }
  pc.patchedScene = undefined
  ctx.events.push({ type: 'Rested', days, from, to: ctx.s.date, hpGained: pc.hp - before, armorRepaired, injuriesCleared: cleared })
}
