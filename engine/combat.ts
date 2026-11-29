// Combat: RED-flavoured house rules, all resolved by the engine.
// Numbers below are this app's own tuning (not copied from any rulebook) — adjust freely.

import { roll, rollD10Exploding } from './dice'
import type { ContentRegistry } from './content/registry'
import type { NpcTemplate } from './content/schema'
import type { Rng } from './rng'
import { addInjury, pcPenalty, type HealCtx } from './healing'
import { consumeLuck, roleSkillBonus, soloInitiativeBonus } from './roles'
import { cyberSkillBonus } from './cyber'
import { captured, decideFate, robbed } from './takenout'
import { dodgeTotal, loadedOf, spend } from './combat2'
import { drugBonus } from './economy'
import { formula, isSeriouslyWounded, onRules, R } from './rules'
import { bandForDistance, distance, freeCellAtBand, hasLineOfSight, inCover, mapSummary, METERS_PER_CELL, stepAway, stepTo, stepToCover, stepToward, type Pos, type SceneMap } from './grid'
import { RANGE_BANDS, type Combatant, type GameEvent, type GameState, type Npc, type RangeBand, type Weapon, type WeaponClass } from './types'

// ---- tuning ----

/** DV to hit with a ranged weapon class at each band (house table). */
export let RANGE_DV: Record<Exclude<WeaponClass, 'melee' | 'brawl'>, Record<RangeBand, number>> = { handgun: { melee: 13, close: 13, medium: 15, far: 20 }, smg: { melee: 15, close: 13, medium: 15, far: 20 }, shotgun: { melee: 13, close: 13, medium: 17, far: 22 }, rifle: { melee: 17, close: 15, medium: 13, far: 15 } }
export let COVER_BONUS = 3
export let WOUNDED_PENALTY = 2
export let HEADSHOT_PENALTY = 8
export let CRIT_BONUS_DAMAGE = 5
/** HP for story NPCs with no enemy template who end up in a fight */
export let CIVILIAN_HP = 25
/** Injury names for crits (from the rules) */
export let CRIT_INJURIES: string[] = []
let CRIT_SIXES = 2
let HEADSHOT_MULT = 2
let MELEE_ARMOR = 0.5
onRules((r) => {
  const c = r.combat
  RANGE_DV = c.rangeDv; COVER_BONUS = c.coverBonus; WOUNDED_PENALTY = c.woundedPenalty; HEADSHOT_PENALTY = c.headshotPenalty
  CRIT_BONUS_DAMAGE = c.critBonusDamage; CIVILIAN_HP = c.civilianHp; CRIT_INJURIES = c.critInjuries.map(i => i.name)
  CRIT_SIXES = c.critSixes; HEADSHOT_MULT = c.headshotMultiplier; MELEE_ARMOR = c.meleeArmorFactor
})

// ---- context handed in by dispatch ----

export interface CombatCtx {
  s: GameState
  rng: Rng
  content: ContentRegistry
  events: GameEvent[]
  /** ask the campaign oracle a yes/no question; returns true on "yes" */
  ask: (question: string, hint: 'likely' | 'even' | 'unlikely') => boolean
  spawn: (templateId: string, count: number, reason: string) => Npc[]
  heal: HealCtx
  /** opens a thread (used when the character is captured) */
  newThread?: (t: Omit<import('./types').Thread, 'id' | 'status' | 'progress' | 'notes'>) => string
}

export class CombatError extends Error {}

// ---- map support (all optional: without a map, range bands are abstract as before) ----

/** Cells a combatant can move in one action: MOVE/2, at least 2 (house rule). */
export const moveCells = (move: number) => Math.max(2, Math.ceil(move / 2))
const mapOf = (ctx: CombatCtx): SceneMap | undefined => ctx.s.scene?.map

/** Derive every combatant's range band and cover from token positions. */
export function syncFromMap(ctx: CombatCtx) {
  const m = mapOf(ctx)
  const pc = m?.tokens.pc
  if (!m || !pc || !ctx.s.combat) return
  let nearest: { p: Pos, d: number } | null = null
  for (const c of ctx.s.combat.order) {
    if (c.id === 'pc') continue
    const p = m.tokens[c.id]
    if (!p) continue
    c.band = bandForDistance(distance(pc, p))
    c.cover = inCover(m, pc, p)
    const n = ctx.s.npcs.find(x => x.id === c.id)
    if (n?.status === 'active' && (!nearest || distance(pc, p) < nearest.d)) nearest = { p, d: distance(pc, p) }
  }
  const me = ctx.s.combat.order.find(c => c.id === 'pc')
  if (me) me.cover = nearest ? inCover(m, nearest.p, pc) : false
}

function moved(ctx: CombatCtx, id: string, from: Pos, to: Pos | null) {
  if (!to || (from.x === to.x && from.y === to.y)) return false
  ctx.events.push({ type: 'TokenMoved', id, name: nameOf(ctx, id), from, to: { ...to } })
  return true
}

/** Put an NPC on the map at a random cell in the given band, if it isn't on it yet. */
export function ensureOnMap(map: SceneMap, rng: Rng, id: string, band: RangeBand) {
  if (map.tokens[id] || !map.tokens.pc) return
  const p = freeCellAtBand(map, rng, map.tokens.pc, band, id)
  if (p) map.tokens[id] = p
}

// ---- helpers ----

export function weaponClass(w: Weapon): WeaponClass {
  if (w.class) return w.class
  const n = `${w.name} ${w.skill}`.toLowerCase()
  if (/brawl|martial|fist|punch/.test(n)) return 'brawl'
  if (/melee|knife|blade|club|sword|claw|katana|bat/.test(n)) return 'melee'
  if (/shotgun/.test(n)) return 'shotgun'
  if (/smg|autofire/.test(n)) return 'smg'
  if (/shoulder|rifle/.test(n)) return 'rifle'
  return 'handgun'
}
const isMelee = (w: Weapon) => ['melee', 'brawl'].includes(weaponClass(w))
const avgDamage = (w: Weapon) => {
  const m = /^(\d*)d(\d+)([+-]\d+)?$/.exec(w.damage)
  return m ? Number(m[1] || 1) * (Number(m[2]) + 1) / 2 + Number(m[3] || 0) : 0
}

const tpl = (ctx: CombatCtx, npc: Npc): NpcTemplate | undefined => npc.templateId ? ctx.content.npc(npc.templateId) : undefined
const npcById = (ctx: CombatCtx, id: string) => ctx.s.npcs.find(n => n.id === id)
const nameOf = (ctx: CombatCtx, id: string) => id === 'pc' ? ctx.s.pc.name : npcById(ctx, id)?.name ?? id
const activeHostiles = (ctx: CombatCtx) => ctx.s.npcs.filter(n => n.hostile && n.status === 'active')
const wounded = (hp: number, max: number) => isSeriouslyWounded(hp, max)

function combatant(ctx: CombatCtx, id: string): Combatant {
  const c = ctx.s.combat?.order.find(x => x.id === id)
  if (!c) throw new CombatError(`${nameOf(ctx, id)} is not in this fight`)
  return c
}

function moveBand(band: RangeBand, dir: 'closer' | 'away'): RangeBand {
  const i = RANGE_BANDS.indexOf(band) + (dir === 'closer' ? -1 : 1)
  return RANGE_BANDS[Math.max(0, Math.min(RANGE_BANDS.length - 1, i))]!
}

function npcStat(ctx: CombatCtx, npc: Npc, stat: keyof NpcTemplate['stats']) {
  return tpl(ctx, npc)?.stats[stat] ?? 5
}
/** template skills are stored as BASE (stat + level) */
function npcSkillBase(ctx: CombatCtx, npc: Npc, skill: string, fallbackStat: keyof NpcTemplate['stats']) {
  const t = tpl(ctx, npc)
  const key = t && Object.keys(t.skills).find(k => k.toLowerCase() === skill.toLowerCase())
  return key ? t!.skills[key]! : npcStat(ctx, npc, fallbackStat)
}
function pcSkillBase(ctx: CombatCtx, skill: string, fallbackStat: 'REF' | 'DEX') {
  const pc = ctx.s.pc
  const k = pc.skills.find(x => x.name.toLowerCase() === skill.toLowerCase())
  return k ? pc.stats[k.stat] + k.level : pc.stats[fallbackStat]
}

// ---- core resolution ----

interface Side { id: string, name: string, base: number, penalty: number }

function resolveAttack(ctx: CombatCtx, attacker: Side, targetId: string, weapon: Weapon, aim: 'body' | 'head') {
  const targetC = combatant(ctx, targetId === 'pc' ? attacker.id : targetId) // band is stored on the NPC side
  let band = targetC.band
  const melee = isMelee(weapon)
  let geoCover: boolean | undefined
  const m = mapOf(ctx)
  const aPos = m?.tokens[attacker.id], tPos = m?.tokens[targetId]
  if (m && aPos && tPos) {
    band = bandForDistance(distance(aPos, tPos))
    if (!melee && !hasLineOfSight(m, aPos, tPos)) throw new CombatError(`No line of sight to ${nameOf(ctx, targetId)}: move first`)
    geoCover = inCover(m, aPos, tPos)
  }
  if (melee && band !== 'melee') throw new CombatError(`${nameOf(ctx, targetId)} is out of reach (${band} range)`)

  const penalty = attacker.penalty + (aim === 'head' ? HEADSHOT_PENALTY : 0)
  const d = rollD10Exploding(ctx.rng)
  const total = attacker.base - penalty + d.total
  let defense: Extract<GameEvent, { type: 'AttackRolled' }>['defense']
  let hit: boolean
  if (melee) {
    // defender evades: DEX + Evasion + d10
    const ed = rollD10Exploding(ctx.rng)
    const evBase = targetId === 'pc' ? pcSkillBase(ctx, 'Evasion', 'DEX') : npcSkillBase(ctx, npcById(ctx, targetId)!, 'Evasion', 'DEX')
    const evTotal = evBase + ed.total
    defense = { kind: 'evade', total: evTotal, rolls: ed.rolls }
    hit = total > evTotal
  }
  else {
    const cover = geoCover ?? (targetId === 'pc' ? combatant(ctx, 'pc').cover : targetC.cover)
    let dv = RANGE_DV[weaponClass(weapon) as keyof typeof RANGE_DV][band] + (cover ? COVER_BONUS : 0)
    // fast enough to dodge bullets: the better of the DV and their dodge
    const dodge = dodgeTotal(ctx, targetId)
    if (dodge !== null && dodge > dv) { dv = dodge; ctx.events.push({ type: 'Dodged', id: targetId, name: nameOf(ctx, targetId), total: dodge }) }
    defense = { kind: 'dv', dv, band, cover }
    hit = total > dv
  }
  ctx.events.push({
    type: 'AttackRolled', attacker: attacker.id, attackerName: attacker.name, target: targetId, targetName: nameOf(ctx, targetId),
    weapon: weapon.name, skill: weapon.skill, base: attacker.base, penalty, rolls: d.rolls, d10: d.total, total, defense, hit, aim,
  })
  if (hit) applyDamage(ctx, attacker.id, targetId, weapon, aim, melee)
}

function applyDamage(ctx: CombatCtx, attackerId: string, targetId: string, weapon: Weapon, aim: 'body' | 'head', melee: boolean) {
  const r = roll(ctx.rng, weapon.damage)
  const sixes = r.rolls.filter(x => x === 6).length
  const isPc = targetId === 'pc'
  const npc = isPc ? undefined : npcById(ctx, targetId)!
  const armor = isPc ? ctx.s.pc.armor : (npc!.armor ??= { head: 0, body: 0 })
  const fullSp = armor[aim]
  const ap = !melee && attackerId === 'pc' && !!ctx.s.pc.weapons.find(w => w.name === weapon.name)?.ap
  const sp = melee || ap ? Math.ceil(fullSp * MELEE_ARMOR) : fullSp
  const through = Math.max(0, r.total - sp)
  const crit = through > 0 && sixes >= CRIT_SIXES ? CRIT_INJURIES[ctx.rng.die(CRIT_INJURIES.length) - 1]! : null
  const hpLoss = through * (aim === 'head' ? HEADSHOT_MULT : 1) + (crit ? CRIT_BONUS_DAMAGE : 0)
  const ablated = through > 0 && fullSp > 0
  if (ablated) armor[aim] = fullSp - 1

  let hpAfter: number, maxHp: number
  if (isPc) {
    ctx.s.pc.hp -= hpLoss
    hpAfter = ctx.s.pc.hp
    maxHp = ctx.s.pc.maxHp
  }
  else {
    npc!.hp = (npc!.hp ?? 0) - hpLoss
    hpAfter = npc!.hp
    maxHp = npc!.maxHp ?? 1
    if (crit) npc!.notes.push(`Injury: ${crit}`)
  }
  const state = hpAfter < 1 ? (isPc ? 'mortally wounded' : 'down') : wounded(hpAfter, maxHp) ? 'seriously wounded' : 'fine'
  ctx.events.push({
    type: 'DamageDealt', attacker: attackerId, target: targetId, targetName: nameOf(ctx, targetId), dice: weapon.damage, rolls: r.rolls,
    raw: r.total, sp, halvedArmor: melee, location: aim, hpLoss, ablated, crit, hpAfter, maxHp, state,
  })
  if (isPc && crit) addInjury(ctx.heal, crit)
  if (!isPc && hpAfter < 1) npc!.status = 'down'
}

// ---- turn flow ----

function current(ctx: CombatCtx): Combatant {
  const c = ctx.s.combat!
  return c.order[c.turn]!
}

function isOut(ctx: CombatCtx, id: string) {
  if (id === 'pc') return false
  const n = npcById(ctx, id)
  return !n || n.status !== 'active'
}

function endIfOver(ctx: CombatCtx): boolean {
  if (!ctx.s.combat) return true
  // the character just dropped: the winners decide what happens (house rule for solo play)
  if (ctx.s.pc.hp < 1 && (ctx.s.pc.deathSaves ?? 0) >= 0 && !ctx.s.combat.fateDecided) {
    ctx.s.combat.fateDecided = true
    const foes = activeHostiles(ctx).filter(n => ctx.s.combat!.order.some(c => c.id === n.id))
    if (foes.length) {
      const { fate, by } = decideFate(ctx, foes)
      if (fate !== 'finished') {
        let lost: string[] = []
        let threadId: string | undefined
        if (fate === 'robbed') lost = robbed(ctx.s)
        else if (ctx.newThread) ({ lost, threadId } = captured(ctx.s, by, { newThread: ctx.newThread }))
        else lost = robbed(ctx.s)
        // they walk away: nobody else is fighting now
        for (const n of foes) n.hostile = false
        ctx.s.combat = null
        ctx.events.push({ type: 'TakenOut', fate: threadId ? 'captured' : 'robbed', by: by.name, lost, threadId })
        ctx.events.push({ type: 'CombatEnded', outcome: 'defeat' })
        return true
      }
      ctx.events.push({ type: 'TakenOut', fate: 'finished', by: by.name, lost: [] })
    }
  }
  if (ctx.s.pc.hp < 1 && (ctx.s.pc.deathSaves ?? 0) < 0) {
    ctx.s.combat = null
    ctx.events.push({ type: 'CombatEnded', outcome: 'defeat' })
    return true
  }
  if (activeHostiles(ctx).filter(n => ctx.s.combat!.order.some(c => c.id === n.id)).length === 0) {
    const anyFled = ctx.s.npcs.some(n => n.status === 'fled' && ctx.s.combat!.order.some(c => c.id === n.id))
    ctx.s.combat = null
    ctx.events.push({ type: 'CombatEnded', outcome: anyFled ? 'fled' : 'victory' })
    return true
  }
  return false
}

function startTurn(ctx: CombatCtx) {
  const c = current(ctx)
  ctx.events.push({ type: 'TurnStarted', round: ctx.s.combat!.round, id: c.id, name: nameOf(ctx, c.id) })
  if (c.id === 'pc' && ctx.s.pc.hp < 1) {
    // House death save: d10 must be ≤ BODY − saves already made.
    const made = Math.max(0, ctx.s.pc.deathSaves ?? 0)
    const target = Math.floor(formula(R().derived.deathSave, { ...ctx.s.pc.stats, saves: made }))
    const d = ctx.rng.die(10)
    const survived = d <= target
    ctx.events.push({ type: 'DeathSave', roll: d, target, survived })
    ctx.s.pc.deathSaves = survived ? made + 1 : -1
    // last chance (solo house rule): once a day, all your remaining Luck keeps you alive; the winners take you out instead
    const luck = ctx.s.pc.luck ?? 0
    if (!survived && R().combat.lastChance && luck > 0 && ctx.s.pc.lastChanceDate !== ctx.s.date) {
      ctx.s.pc.luck = 0
      ctx.s.pc.lastChanceDate = ctx.s.date
      ctx.s.pc.deathSaves = 0
      ctx.events.push({ type: 'LastChance', luckSpent: luck })
      const foes = activeHostiles(ctx).filter(n => ctx.s.combat!.order.some(o => o.id === n.id))
      if (foes.length) {
        const by = foes[0]!
        const arrests = foes.some(n => (n.templateId && ctx.content.npc(n.templateId)?.behavior.includes('arrests')))
        let lost: string[]
        let threadId: string | undefined
        if (arrests && ctx.newThread) ({ lost, threadId } = captured(ctx.s, by, { newThread: ctx.newThread }))
        else lost = robbed(ctx.s)
        for (const n of foes) n.hostile = false
        ctx.s.combat = null
        ctx.events.push({ type: 'TakenOut', fate: threadId ? 'captured' : 'robbed', by: by.name, lost, threadId })
        ctx.events.push({ type: 'CombatEnded', outcome: 'defeat' })
      }
    }
  }
}

/** Advance to the next living combatant; run NPC turns until it's the player's turn again. */
export function advance(ctx: CombatCtx) {
  if (!ctx.s.combat) throw new CombatError('No fight in progress')
  for (let guard = 0; guard < 100; guard++) {
    if (endIfOver(ctx)) return
    const cb = ctx.s.combat!
    cb.turn += 1
    if (cb.turn >= cb.order.length) { cb.turn = 0; cb.round += 1 }
    const c = current(ctx)
    if (isOut(ctx, c.id)) continue
    startTurn(ctx)
    if (endIfOver(ctx)) return
    if (c.id === 'pc') return
    npcTurn(ctx, c)
  }
}

/** Enemies split their attention: the player twice as likely as each ally they can actually hit. */
function enemyTarget(ctx: CombatCtx, attackerId: string, weapon: Weapon): string {
  const m = mapOf(ctx)
  const me = m?.tokens[attackerId]
  const allies = ctx.s.combat!.order.filter(c => c.id !== 'pc' && npcById(ctx, c.id)?.ally && npcById(ctx, c.id)?.status === 'active').filter((c) => {
    if (!m || !me || !m.tokens[c.id]) return !isMelee(weapon) || c.band === 'melee'
    return isMelee(weapon) ? distance(me, m.tokens[c.id]!) <= 1 : hasLineOfSight(m, me, m.tokens[c.id]!)
  })
  if (!allies.length) return 'pc'
  const roll = ctx.rng.die(allies.length + 2)
  return roll <= 2 ? 'pc' : allies[roll - 3]!.id
}

/** A crew member's turn: go for the nearest enemy with whatever hurts it most. */
function allyTurn(ctx: CombatCtx, c: Combatant) {
  const ally = npcById(ctx, c.id)!
  const t = tpl(ctx, ally)
  // story people who step in carry a cheap pistol; templates use their own weapons
  const weapons = (t?.weapons ?? [{ name: 'Light Pistol', skill: 'Handgun', damage: '2d6', rof: 2 }]) as Weapon[]
  const perk = t?.ally?.perk
  // a medic's first job is keeping you alive
  if (perk === 'medic' && ctx.s.pc.hp > 0 && isSeriouslyWounded(ctx.s.pc.hp, ctx.s.pc.maxHp) && (c.healsGiven ?? 0) < 2) {
    c.healsGiven = (c.healsGiven ?? 0) + 1
    const amount = Math.min(ctx.s.pc.maxHp - ctx.s.pc.hp, roll(ctx.rng, '2d6').total + 2)
    ctx.s.pc.hp += amount
    ctx.events.push({ type: 'AllyHelped', id: ally.id, name: ally.name, what: `patches you up under fire (+${amount} HP)` })
    return
  }
  if (perk === 'medic' && ctx.s.pc.hp < 1 && (ctx.s.pc.deathSaves ?? 0) >= 0 && !c.stabilizedPc) {
    c.stabilizedPc = true
    ctx.s.pc.hp = 1
    ctx.s.pc.deathSaves = undefined
    ctx.events.push({ type: 'AllyHelped', id: ally.id, name: ally.name, what: 'drags you into cover and stabilizes you (1 HP)' })
    return
  }
  // a hacker fries one enemy's optics per fight: they lose their next attack
  if (perk === 'hacker' && !c.hacked) {
    const mark = ctx.s.combat!.order.find(o => o.id !== 'pc' && !o.pinned && npcById(ctx, o.id)?.hostile && npcById(ctx, o.id)?.status === 'active')
    if (mark) {
      c.hacked = true
      mark.pinned = true
      ctx.events.push({ type: 'AllyHelped', id: ally.id, name: ally.name, what: `fries ${nameOf(ctx, mark.id)}'s optics: they're blind for a turn` })
      return
    }
  }
  const m = mapOf(ctx)
  const foesNow = ctx.s.combat!.order.filter(o => o.id !== 'pc' && !npcById(ctx, o.id)?.ally && npcById(ctx, o.id)?.status === 'active')
  if (!foesNow.length) return
  const dist = (o: Combatant) => (m?.tokens[o.id] && m.tokens[ally.id] ? distance(m.tokens[ally.id]!, m.tokens[o.id]!) : RANGE_BANDS.indexOf(o.band) * 3)
  const target = [...foesNow].sort((a, b) => dist(a) - dist(b))[0]!
  const foe = npcById(ctx, target.id)!
  if (m && m.tokens[ally.id] && m.tokens[foe.id]) {
    const me = () => m.tokens[ally.id]!
    const there = m.tokens[foe.id]!
    const ranged = weapons.filter(w => !isMelee(w))
    if ((!ranged.length && distance(me(), there) > 1) || !hasLineOfSight(m, me(), there)) {
      const from = { ...me() }
      moved(ctx, ally.id, from, stepToward(m, ally.id, there, moveCells(npcStat(ctx, ally, 'MOVE'))))
      syncFromMap(ctx)
    }
    const adjacent = distance(me(), there) <= 1
    const w = bestWeapon(weapons, adjacent, foe.armor?.body ?? 0)
    if (!w || (isMelee(w) ? !adjacent : !hasLineOfSight(m, me(), there))) return
    volley(ctx, { id: ally.id, name: ally.name, base: npcSkillBase(ctx, ally, w.skill, isMelee(w) ? 'DEX' : 'REF'), penalty: wounded(ally.hp ?? 1, ally.maxHp ?? 1) ? WOUNDED_PENALTY : 0 }, foe.id, w, 'body')
    return
  }
  const w = bestWeapon(weapons, target.band === 'melee', foe.armor?.body ?? 0)
  if (!w) return
  volley(ctx, { id: ally.id, name: ally.name, base: npcSkillBase(ctx, ally, w.skill, isMelee(w) ? 'DEX' : 'REF'), penalty: 0 }, foe.id, w, 'body')
}

function npcTurn(ctx: CombatCtx, c: Combatant) {
  const npc = npcById(ctx, c.id)!
  if (npc.ally) return allyTurn(ctx, c)
  const t = tpl(ctx, npc)
  const behavior = new Set(t?.behavior ?? [])
  const hp = npc.hp ?? 1
  const max = npc.maxHp ?? 1

  // 1) morale — the oracle decides
  if (wounded(hp, max) && npc.tier !== 'boss' && !behavior.has('never_flees') && !c.checkedFlee) {
    c.checkedFlee = true
    const hint = [...behavior].some(b => b.startsWith('flees')) ? 'likely' : npc.tier === 'miniboss' ? 'unlikely' : 'even'
    if (ctx.ask(`Does ${npc.name}, badly hurt, break and run?`, hint)) {
      npc.status = 'fled'
      ctx.events.push({ type: 'NpcFled', id: npc.id, name: npc.name })
      return
    }
  }
  // 2) reinforcements — the oracle decides
  if (behavior.has('calls_backup') && !c.calledBackup && (wounded(hp, max) || ctx.s.combat!.round >= 2)) {
    c.calledBackup = true
    if (ctx.ask(`Does ${npc.name} get backup on the radio?`, 'unlikely') && npc.templateId) {
      const [extra] = ctx.spawn(npc.templateId, 1, `backup called by ${npc.name}`)
      if (extra) {
        const roll = ctx.rng.die(10)
        ctx.s.combat!.order.push({ id: extra.id, initiative: npcStat(ctx, extra, 'REF') + roll, band: 'far', cover: false })
        const mm = mapOf(ctx)
        if (mm) { ensureOnMap(mm, ctx.rng, extra.id, 'far'); syncFromMap(ctx) }
        ctx.events.push({ type: 'NpcDecision', id: npc.id, name: npc.name, decision: `calls it in — ${extra.name} is on the way (far range)` })
      }
    }
  }
  // pinned by suppressive fire or a flashbang: head down this turn
  if (c.pinned) {
    c.pinned = false
    ctx.events.push({ type: 'NpcDecision', id: npc.id, name: npc.name, decision: 'keeps their head down' })
    return
  }
  // 3) positioning
  const weapons = (t?.weapons ?? [{ name: 'Fists', skill: 'Brawling', damage: '1d6', rof: 2 }]) as Weapon[]
  const melee = weapons.filter(isMelee).sort((a, b) => avgDamage(b) - avgDamage(a))
  const ranged = weapons.filter(w => !isMelee(w)).sort((a, b) => avgDamage(b) - avgDamage(a))
  const wantsMelee = behavior.has('berserk') || ranged.length === 0
  const m = mapOf(ctx)
  if (m && m.tokens[npc.id] && m.tokens.pc) {
    const pcPos = m.tokens.pc
    const me = () => m.tokens[npc.id]!
    const steps = moveCells(npcStat(ctx, npc, 'MOVE'))
    const adjacent = () => distance(me(), pcPos) <= 1
    const sees = () => hasLineOfSight(m, me(), pcPos)
    const go = (to: Pos | null, from: Pos) => {
      const before = bandForDistance(distance(from, pcPos))
      if (moved(ctx, npc.id, from, to)) ctx.events.push({ type: 'Moved', id: npc.id, name: npc.name, from: before, to: bandForDistance(distance(me(), pcPos)) })
    }
    const from = { ...me() }
    if (wantsMelee && !adjacent()) go(stepToward(m, npc.id, pcPos, steps), from)
    else if (!wantsMelee && !sees()) go(stepToward(m, npc.id, pcPos, steps), from) // regain line of sight
    else if (behavior.has('uses_cover') && !adjacent() && !inCover(m, pcPos, me())) {
      const spot = stepToCover(m, npc.id, [pcPos], steps)
      if (spot && moved(ctx, npc.id, from, spot)) ctx.events.push({ type: 'TookCover', id: npc.id, name: npc.name })
    }
    syncFromMap(ctx)
    const weapon = bestWeapon(weapons, adjacent(), ctx.s.pc.armor.body)!
    if (isMelee(weapon) ? !adjacent() : !sees()) return
    const base = npcSkillBase(ctx, npc, weapon.skill, isMelee(weapon) ? 'DEX' : 'REF')
    volley(ctx, { id: npc.id, name: npc.name, base, penalty: wounded(hp, max) ? WOUNDED_PENALTY : 0 }, enemyTarget(ctx, npc.id, weapon), weapon, 'body')
    return
  }
  if (behavior.has('uses_cover') && !c.cover && c.band !== 'melee' && !wantsMelee) {
    c.cover = true
    ctx.events.push({ type: 'TookCover', id: npc.id, name: npc.name })
  }
  if (wantsMelee && c.band !== 'melee') {
    const from = c.band
    c.band = moveBand(c.band, 'closer')
    c.cover = false
    ctx.events.push({ type: 'Moved', id: npc.id, name: npc.name, from, to: c.band })
    if (c.band !== 'melee' && !ranged.length) return // still closing in
  }
  // 4) attack
  const weapon = bestWeapon(weapons, c.band === 'melee', ctx.s.pc.armor.body)!
  if (isMelee(weapon) && c.band !== 'melee') return
  const base = npcSkillBase(ctx, npc, weapon.skill, isMelee(weapon) ? 'DEX' : 'REF')
  volley(ctx, { id: npc.id, name: npc.name, base, penalty: wounded(hp, max) ? WOUNDED_PENALTY : 0 }, enemyTarget(ctx, npc.id, weapon), weapon, 'body')
}

/**
 * The weapon that should hurt most: expected damage past armor (melee halves armor), times shots per action.
 * Melee weapons only when adjacent; guns work at any range (point-blank included).
 */
export function bestWeapon(weapons: Weapon[], adjacent: boolean, sp: number): Weapon | undefined {
  const score = (w: Weapon) => {
    const through = Math.max(0.5, avgDamage(w) - (isMelee(w) ? Math.ceil(sp / 2) : sp))
    return through * Math.max(1, Math.min(2, w.rof ?? 1))
  }
  return weapons.filter(w => adjacent || !isMelee(w)).sort((a, b) => score(b) - score(a))[0] ?? weapons.find(isMelee)
}

/** One attack action: a weapon with rate of fire 2 shoots (or strikes) twice. Aimed shots are always single. */
function volley(ctx: CombatCtx, attacker: Side, targetId: string, weapon: Weapon, aim: 'body' | 'head') {
  const shots = aim === 'head' ? 1 : Math.max(1, Math.min(2, weapon.rof ?? 1))
  for (let i = 0; i < shots; i++) {
    if (targetId === 'pc' ? ctx.s.pc.hp < 1 : isOut(ctx, targetId)) return
    if (!spendRound(ctx, attacker.id, weapon)) return
    resolveAttack(ctx, attacker, targetId, weapon, aim)
  }
}

/** Ammo: true = the shot can be fired. */
function spendRound(ctx: CombatCtx, attackerId: string, weapon: Weapon) {
  return spend(ctx, attackerId, weapon, 1)
}

// ---- player-facing actions ----

export function startCombat(ctx: CombatCtx, npcIds?: string[]) {
  if (ctx.s.combat) throw new CombatError('A fight is already in progress')
  const foes = (npcIds?.length ? npcIds.map(id => npcById(ctx, id)).filter((n): n is Npc => !!n) : activeHostiles(ctx))
    .filter(n => n.status === 'active' && !n.ally)
  const crew = ctx.s.npcs.filter(n => n.ally && n.status === 'active' && (ctx.s.crew ?? []).some(c => c.npcId === n.id))
  // friendly locals might step in (the oracle decides; allies of yours more readily)
  const here = ctx.s.scene?.no
  for (const n of ctx.s.npcs) {
    if (n.ally || n.hostile || n.status !== 'active' || foes.includes(n)) continue
    if (!['friendly', 'allied'].includes(n.attitude ?? '')) continue
    if (!(n.locationId && n.locationId === ctx.s.locationId) && !(here !== undefined && n.lastSeenScene === here)) continue
    if (ctx.ask(`Does ${n.name} step in to help?`, n.attitude === 'allied' ? 'likely' : 'unlikely')) {
      n.ally = true
      n.tempAlly = true
      crew.push(n)
      ctx.events.push({ type: 'AllyHelped', id: n.id, name: n.name, what: 'steps in on your side' })
    }
  }
  if (!foes.length) throw new CombatError('No active hostiles to fight')
  foes.forEach((n) => {
    n.hostile = true
    // people from the story (not spawned from a template) get civilian combat stats
    if (n.maxHp === undefined) { n.hp = n.maxHp = CIVILIAN_HP; n.armor ??= { head: 0, body: 0 } }
  })

  const bandFor = (d: number): RangeBand => (d === 1 ? 'melee' : d <= 3 ? 'close' : d <= 5 ? 'medium' : 'far')
  const pcRoll = rollD10Exploding(ctx.rng)
  const order: (Combatant & { roll: number })[] = [
    { id: 'pc', initiative: ctx.s.pc.stats.REF + soloInitiativeBonus(ctx.s) + pcRoll.total, band: 'melee', cover: false, roll: pcRoll.total },
    ...foes.map((n) => {
      const r = rollD10Exploding(ctx.rng)
      return { id: n.id, initiative: npcStat(ctx, n, 'REF') + r.total, band: bandFor(ctx.rng.die(6)), cover: false, roll: r.total }
    }),
    ...crew.map((n) => {
      if (n.maxHp === undefined) { n.hp = n.maxHp = CIVILIAN_HP; n.armor ??= { head: 0, body: 0 } }
      const r = rollD10Exploding(ctx.rng)
      return { id: n.id, initiative: npcStat(ctx, n, 'REF') + r.total, band: 'close' as RangeBand, cover: false, roll: r.total }
    }),
  ]
  order.sort((a, b) => b.initiative - a.initiative || (a.id === 'pc' ? -1 : 1))
  ctx.s.combat = { round: 1, order: order.map(({ roll: _r, ...c }) => c), turn: 0, log: [] }
  const m = mapOf(ctx)
  if (m) {
    for (const o of order) if (o.id !== 'pc') ensureOnMap(m, ctx.rng, o.id, o.band)
    syncFromMap(ctx)
    for (const o of order) o.band = ctx.s.combat.order.find(c => c.id === o.id)!.band
  }
  ctx.events.push({ type: 'CombatStarted', order: order.map(o => ({ id: o.id, name: nameOf(ctx, o.id), initiative: o.initiative, roll: o.roll, band: o.band })) })
  startTurn(ctx)
  if (ctx.s.combat && current(ctx).id !== 'pc') {
    npcTurn(ctx, current(ctx))
    advance(ctx)
  }
}

export function requirePcTurn(ctx: CombatCtx) {
  if (!ctx.s.combat) throw new CombatError('No fight in progress')
  if (current(ctx).id !== 'pc') throw new CombatError(`It's ${nameOf(ctx, current(ctx).id)}'s turn`)
  if (ctx.s.pc.hp < 1) throw new CombatError(`${ctx.s.pc.name} is mortally wounded and can't act`)
}

export function pcAttack(ctx: CombatCtx, targetId: string | undefined, weaponName: string | undefined, aim: 'body' | 'head') {
  requirePcTurn(ctx)
  const pc = ctx.s.pc
  const targets = ctx.s.combat!.order.filter(c => c.id !== 'pc' && !isOut(ctx, c.id) && !npcById(ctx, c.id)?.ally)
  const m = mapOf(ctx)
  const dist = (c: Combatant) => (m?.tokens[c.id] && m.tokens.pc ? distance(m.tokens.pc, m.tokens[c.id]!) : RANGE_BANDS.indexOf(c.band) * 6)
  const target = targetId ? targets.find(c => c.id === targetId) : [...targets].sort((a, b) => dist(a) - dist(b))[0]
  if (!target) throw new CombatError(targetId ? `${nameOf(ctx, targetId)} can't be attacked` : 'No one left to attack')
  let weapon = weaponName ? pc.weapons.find(w => w.name.toLowerCase() === weaponName.toLowerCase()) : undefined
  if (!weapon) {
    // sensible default: whatever hurts this target most from here (armor counts; melee halves it)
    const adjacentNow = m?.tokens[target.id] && m.tokens.pc ? distance(m.tokens.pc, m.tokens[target.id]!) <= 1 : target.band === 'melee'
    weapon = bestWeapon(pc.weapons.filter(w => loadedOf(w) > 0), adjacentNow, npcById(ctx, target.id)?.armor?.body ?? 0)
  }
  if (weapon && loadedOf(weapon) <= 0) throw new CombatError(`The ${weapon.name} is empty: reload`)
  if (!weapon) throw new CombatError(`${pc.name} has no weapon`)
  const base = pcSkillBase(ctx, weapon.skill, isMelee(weapon) ? 'DEX' : 'REF') + roleSkillBonus(ctx.s, weapon.skill).value + cyberSkillBonus(ctx.s, ctx.content, weapon.skill).value + drugBonus(ctx.s, weapon.skill).value
  const luck = consumeLuck(ctx.s, ctx.events, `attack with ${weapon.name}`)
  volley(ctx, { id: 'pc', name: pc.name, base: base + luck, penalty: pcPenalty(ctx.s, ctx.content).penalty }, target.id, weapon, aim)
}

export function pcMove(ctx: CombatCtx, direction: 'closer' | 'away', targetId?: string) {
  requirePcTurn(ctx)
  const foes = ctx.s.combat!.order.filter(c => c.id !== 'pc' && !isOut(ctx, c.id))
  const m = mapOf(ctx)
  if (m?.tokens.pc) {
    const pc = m.tokens.pc
    const target = (targetId ? foes.find(c => c.id === targetId) : undefined)
      ?? [...foes].filter(c => m.tokens[c.id]).sort((a, b) => distance(pc, m.tokens[a.id]!) - distance(pc, m.tokens[b.id]!))[0]
    const tPos = target && m.tokens[target.id]
    if (!target || !tPos) throw new CombatError('Nobody to move relative to')
    const from = { ...pc }
    const before = bandForDistance(distance(pc, tPos))
    const steps = moveCells(ctx.s.pc.stats.MOVE)
    const to = direction === 'closer' ? stepToward(m, 'pc', tPos, steps) : stepAway(m, 'pc', tPos, steps)
    if (!moved(ctx, 'pc', from, to)) throw new CombatError(direction === 'closer' ? `Can't get any closer to ${nameOf(ctx, target.id)}` : 'Nowhere further to go')
    ctx.events.push({ type: 'Moved', id: 'pc', name: `${ctx.s.pc.name} ↔ ${nameOf(ctx, target.id)}`, from: before, to: bandForDistance(distance(m.tokens.pc!, tPos)) })
    syncFromMap(ctx)
    return
  }
  const affected = targetId ? foes.filter(c => c.id === targetId) : foes
  for (const c of affected) {
    const from = c.band
    c.band = moveBand(c.band, direction)
    if (from !== c.band) ctx.events.push({ type: 'Moved', id: 'pc', name: `${ctx.s.pc.name} ↔ ${nameOf(ctx, c.id)}`, from, to: c.band })
  }
  combatant(ctx, 'pc').cover = false
}

export function pcCover(ctx: CombatCtx) {
  requirePcTurn(ctx)
  const m = mapOf(ctx)
  if (m?.tokens.pc) {
    const pc = m.tokens.pc
    const foes = ctx.s.combat!.order.filter(c => c.id !== 'pc' && !isOut(ctx, c.id) && m.tokens[c.id])
    if (!foes.length) throw new CombatError('Nobody to take cover from')
    const from = { ...pc }
    const spot = stepToCover(m, 'pc', foes.map(f => m.tokens[f.id]!), moveCells(ctx.s.pc.stats.MOVE))
    if (!spot) throw new CombatError('No cover within reach: move somewhere first')
    moved(ctx, 'pc', from, spot)
    syncFromMap(ctx)
    ctx.events.push({ type: 'TookCover', id: 'pc', name: ctx.s.pc.name })
    return
  }
  combatant(ctx, 'pc').cover = true
  ctx.events.push({ type: 'TookCover', id: 'pc', name: ctx.s.pc.name })
}

/** Click-to-move on the grid: up to MOVE/2 cells along a free path. */
export function pcMoveTo(ctx: CombatCtx, to: Pos) {
  requirePcTurn(ctx)
  const m = mapOf(ctx)
  if (!m?.tokens.pc) throw new CombatError('This scene has no map')
  const from = { ...m.tokens.pc }
  const steps = moveCells(ctx.s.pc.stats.MOVE)
  if (!stepTo(m, 'pc', to, steps)) throw new CombatError(`Too far or blocked: you can move ${steps} cells (${steps * METERS_PER_CELL} m) a turn`)
  moved(ctx, 'pc', from, to)
  syncFromMap(ctx)
}

export function endCombat(ctx: CombatCtx) {
  if (!ctx.s.combat) throw new CombatError('No fight in progress')
  ctx.s.combat = null
  ctx.events.push({ type: 'CombatEnded', outcome: 'ended' })
}

/** The PC's own band/cover live on its combatant entry; NPC bands are distance-to-PC. */
export function combatSummary(s: GameState): string {
  if (!s.combat) return ''
  const foes = s.combat.order.filter(c => c.id !== 'pc' && s.npcs.find(n => n.id === c.id)?.status === 'active')
  const closest = [...foes].sort((a, b) => RANGE_BANDS.indexOf(a.band) - RANGE_BANDS.indexOf(b.band))[0]?.id
  const lines = s.combat.order.map((c, i) => {
    const marker = i === s.combat!.turn ? '▶' : ' '
    if (c.id === 'pc') return `${marker} ${s.pc.name} (you) init ${c.initiative}, HP ${s.pc.hp}/${s.pc.maxHp}${c.cover ? ', in cover' : ''}`
    const n = s.npcs.find(x => x.id === c.id)
    return `${marker} ${n?.name ?? c.id} [id ${n?.id}] init ${c.initiative}, ${n?.status}, HP ${n?.hp}/${n?.maxHp}, ${c.band} range${c.cover ? ', in cover' : ''}${c.id === closest ? ' ← CLOSEST' : ''}`
  })
  const m = s.scene?.map
  const where = m ? `\n${mapSummary(m, id => (id === 'pc' ? s.pc.name : s.npcs.find(n => n.id === id)?.name ?? id))}` : ''
  return `COMBAT round ${s.combat.round}:\n${lines.join('\n')}${where}`
}
