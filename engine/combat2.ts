// Combat, part two (house rules): ammo and reloading, autofire, suppressive fire, grenades.
import { roll, rollD10Exploding } from './dice'
import { distance } from './grid'
import { loseItem, type EconCtx } from './economy'
import { cyberSkillBonus } from './cyber'
import { roleSkillBonus } from './roles'
import type { CombatCtx } from './combat'
import { CombatError } from './combat'
import { onRules } from './rules'
import type { Combatant, InventoryItem, Npc, RangeBand, Weapon } from './types'

export const MAG_DEFAULT: Record<string, number> = { handgun: 8, smg: 30, shotgun: 4, rifle: 25 }
export let AUTOFIRE_ROUNDS = 10
/** DV to land autofire at each range (house table) */
export let AUTOFIRE_DV: Record<RangeBand, number> = { melee: 17, close: 15, medium: 17, far: 21 }
export let THROW_DV: Record<RangeBand, number> = { melee: 15, close: 13, medium: 15, far: 19 }
/** REF needed to try to dodge bullets */
export let DODGE_REF = 8
let AUTOFIRE_MAX = 3
onRules((r) => { AUTOFIRE_ROUNDS = r.combat.autofireRounds; AUTOFIRE_DV = r.combat.autofireDv; THROW_DV = r.combat.throwDv; DODGE_REF = r.combat.dodgeRef; AUTOFIRE_MAX = r.combat.autofireMaxMultiplier })

const gunClass = (w: Weapon) => w.class ?? (w.skill === 'Handgun' ? 'handgun' : w.skill === 'Shoulder Arms' ? 'rifle' : 'melee')
export const isGun = (w: Weapon) => ['handgun', 'smg', 'shotgun', 'rifle'].includes(gunClass(w))
export const magazineOf = (w: Weapon) => w.magazine ?? MAG_DEFAULT[gunClass(w)] ?? 0
export const loadedOf = (w: Weapon) => (isGun(w) ? w.loaded ?? magazineOf(w) : Infinity)
export const canAutofire = (w: Weapon) => isGun(w) && (gunClass(w) === 'smg' || /autofire/i.test(w.notes ?? ''))

/** Which ammo boxes fit a gun. */
export function ammoFor(w: Weapon): string[] {
  const c = gunClass(w)
  if (c === 'shotgun') return ['ammo-shells']
  if (c === 'rifle') return ['ammo-rifle', 'ammo-ap']
  if (c === 'smg') return ['ammo-smg', 'ammo-pistol', 'ammo-ap']
  return ['ammo-pistol', 'ammo-ap']
}

/** Spend rounds from the player's gun. NPCs are assumed to manage their own ammo. */
export function spend(ctx: CombatCtx, attackerId: string, w: Weapon, n = 1): boolean {
  if (attackerId !== 'pc' || !isGun(w)) return true
  const pw = ctx.s.pc.weapons.find(x => x.name === w.name) ?? w
  const left = loadedOf(pw)
  if (left < n) { ctx.events.push({ type: 'OutOfAmmo', weapon: pw.name }); return false }
  pw.loaded = left - n
  return true
}

/** Reload a gun from a box in the bag (one box per reload). AP rounds make armor count half until the next reload. */
export function reload(ctx: CombatCtx, econ: EconCtx, weaponName?: string, preferAp = false) {
  const pc = ctx.s.pc
  const guns = pc.weapons.filter(isGun)
  const w = weaponName ? guns.find(x => x.name.toLowerCase() === weaponName.toLowerCase()) : guns.sort((a, b) => loadedOf(a) / magazineOf(a) - loadedOf(b) / magazineOf(b))[0]
  if (!w) throw new CombatError('No gun to reload')
  if (loadedOf(w) >= magazineOf(w)) throw new CombatError(`${w.name} is already full`)
  const fits = ammoFor(w)
  const boxes = (pc.inventory ?? []).filter((i: InventoryItem) => i.qty > 0 && i.itemId && fits.includes(i.itemId))
  const box = (preferAp ? boxes.find(b => b.itemId === 'ammo-ap') : boxes.find(b => b.itemId !== 'ammo-ap')) ?? boxes[0]
  if (!box) throw new CombatError(`No ammo for the ${w.name} (needs ${fits.map(f => ctx.content.item(f)?.name ?? f).join(' or ')})`)
  loseItem(econ, box.id, 1, `reloaded the ${w.name}`)
  w.loaded = magazineOf(w)
  w.ap = box.itemId === 'ammo-ap'
  ctx.events.push({ type: 'Reloaded', weapon: w.name, ammo: box.name, ap: !!w.ap })
}

function bandTo(ctx: CombatCtx, c: Combatant): RangeBand {
  const m = ctx.s.scene?.map
  const a = m?.tokens.pc, b = m?.tokens[c.id]
  if (m && a && b) { const d = distance(a, b); return d <= 1 ? 'melee' : d <= 3 ? 'close' : d <= 6 ? 'medium' : 'far' }
  return c.band
}
const foes = (ctx: CombatCtx) => ctx.s.combat!.order.filter(c => c.id !== 'pc' && ctx.s.npcs.find(n => n.id === c.id && !n.ally)?.status === 'active')
const npc = (ctx: CombatCtx, id: string) => ctx.s.npcs.find(n => n.id === id)!
function pcBase(ctx: CombatCtx, skill: string) {
  const k = ctx.s.pc.skills.find(x => x.name.toLowerCase() === skill.toLowerCase())
  return ctx.s.pc.stats.REF + (k?.level ?? 0) + roleSkillBonus(ctx.s, skill).value + cyberSkillBonus(ctx.s, ctx.content, skill).value
}
function hurt(ctx: CombatCtx, n: Npc, dice: string, armorFactor = 1, why = '') {
  const r = roll(ctx.rng, dice)
  const sp = Math.floor((n.armor?.body ?? 0) * armorFactor)
  const loss = Math.max(0, r.total - sp)
  n.hp = (n.hp ?? 0) - loss
  if (loss > 0 && n.armor && n.armor.body > 0 && armorFactor > 0) n.armor.body -= 1
  ctx.events.push({ type: 'DamageDealt', attacker: 'pc', target: n.id, targetName: n.name, dice, rolls: r.rolls, raw: r.total, sp, halvedArmor: armorFactor < 1, location: 'body', hpLoss: loss, ablated: loss > 0 && sp > 0, crit: null, hpAfter: n.hp, maxHp: n.maxHp ?? 1, state: n.hp < 1 ? 'down' : n.hp <= (n.maxHp ?? 1) / 2 ? 'seriously wounded' : 'fine' })
  if (n.hp < 1) n.status = 'down'
  void why
}

/** Autofire: 10 rounds at one target; land it and the damage multiplies with how well you beat the DV (×2, max ×3). */
export function autofire(ctx: CombatCtx, targetId?: string) {
  const w = ctx.s.pc.weapons.find(canAutofire)
  if (!w) throw new CombatError('No autofire-capable weapon')
  const targets = foes(ctx)
  const t = targetId ? targets.find(c => c.id === targetId) : targets.sort((a, b) => ['melee', 'close', 'medium', 'far'].indexOf(bandTo(ctx, a)) - ['melee', 'close', 'medium', 'far'].indexOf(bandTo(ctx, b)))[0]
  if (!t) throw new CombatError('No one to shoot')
  if (!spend(ctx, 'pc', w, AUTOFIRE_ROUNDS)) throw new CombatError(`${w.name} needs ${AUTOFIRE_ROUNDS} rounds for autofire: reload`)
  const band = bandTo(ctx, t)
  const dv = AUTOFIRE_DV[band] + (t.cover ? 3 : 0)
  const total = pcBase(ctx, 'Autofire') + rollD10Exploding(ctx.rng).total
  const hit = total > dv
  const multiplier = hit ? Math.min(AUTOFIRE_MAX, 1 + Math.max(1, Math.floor((total - dv) / 3))) : 0
  ctx.events.push({ type: 'Autofire', weapon: w.name, target: t.id, targetName: npc(ctx, t.id).name, total, dv, hit, multiplier })
  if (hit) hurt(ctx, npc(ctx, t.id), `${multiplier * 2}d6`, w.ap ? 0.5 : 1)
}

/** Suppressive fire: 10 rounds; everyone in range keeps their head down (WILL + Concentration vs your Autofire) or loses their next attack. */
export function suppress(ctx: CombatCtx) {
  const w = ctx.s.pc.weapons.find(canAutofire)
  if (!w) throw new CombatError('No autofire-capable weapon')
  if (!spend(ctx, 'pc', w, AUTOFIRE_ROUNDS)) throw new CombatError(`${w.name} needs ${AUTOFIRE_ROUNDS} rounds: reload`)
  const mine = pcBase(ctx, 'Autofire') + rollD10Exploding(ctx.rng).total
  const pinned: string[] = [], held: string[] = []
  for (const c of foes(ctx)) {
    if (bandTo(ctx, c) === 'far') continue
    const n = npc(ctx, c.id)
    const t = n.templateId ? ctx.content.npc(n.templateId) : undefined
    if (t?.behavior.includes('machine') || t?.behavior.includes('berserk')) { held.push(n.name); continue }
    const will = (t?.stats.WILL ?? 5) + (t?.skills.Concentration ? t.skills.Concentration - (t.stats.WILL ?? 5) : 0) + rollD10Exploding(ctx.rng).total
    if (will >= mine) held.push(n.name)
    else { c.pinned = true; c.cover = true; pinned.push(n.name) }
  }
  ctx.events.push({ type: 'Suppressed', weapon: w.name, pinned, held })
}

/** Throw a grenade from the bag. Frag hurts the target and everyone next to it; flashbangs pin; EMP fries machines. */
export function throwGrenade(ctx: CombatCtx, econ: EconCtx, itemId?: string, targetId?: string) {
  const inv = (ctx.s.pc.inventory ?? []).find(i => i.kind === 'explosive' && i.qty > 0 && (!itemId || i.itemId === itemId || i.id === itemId))
  if (!inv) throw new CombatError('No grenade in the bag')
  const targets = foes(ctx)
  const t = targetId ? targets.find(c => c.id === targetId) : targets[0]
  if (!t) throw new CombatError('No one to throw at')
  loseItem(econ, inv.id, 1, 'thrown')
  const band = bandTo(ctx, t)
  const dv = THROW_DV[band]
  const ath = ctx.s.pc.skills.find(x => x.name === 'Athletics')
  const total = ctx.s.pc.stats.DEX + (ath?.level ?? 0) + rollD10Exploding(ctx.rng).total
  const hit = total > dv
  // who is caught: the target, plus anyone adjacent to it on the map (or at the same range without a map)
  const m = ctx.s.scene?.map
  const at = m?.tokens[t.id]
  const caught = hit ? targets.filter(c => c.id === t.id || (at && m!.tokens[c.id] ? distance(at, m!.tokens[c.id]!) <= 1 : bandTo(ctx, c) === band)) : []
  ctx.events.push({ type: 'GrenadeThrown', item: inv.name, target: t.id, targetName: npc(ctx, t.id).name, hit, total, dv, caught: caught.map(c => npc(ctx, c.id).name) })
  for (const c of caught) {
    const n = npc(ctx, c.id)
    const machine = !!(n.templateId && ctx.content.npc(n.templateId)?.behavior.includes('machine'))
    if (inv.itemId === 'grenade-flash') { if (!machine) { c.pinned = true; ctx.events.push({ type: 'Pinned', id: n.id, name: n.name }) } }
    else if (inv.itemId === 'grenade-emp') { if (machine) hurt(ctx, n, '4d6', 0) }
    else hurt(ctx, n, '5d6', 1)
  }
}

/** High-REF characters can try to dodge a bullet: their DEX + Evasion + d10 replaces the DV if it's higher. */
export function dodgeTotal(ctx: CombatCtx, targetId: string): number | null {
  if (targetId === 'pc') {
    if (ctx.s.pc.stats.REF < DODGE_REF) return null
    const ev = ctx.s.pc.skills.find(x => x.name === 'Evasion')
    return ctx.s.pc.stats.DEX + (ev?.level ?? 0) + rollD10Exploding(ctx.rng).total
  }
  const n = npc(ctx, targetId)
  const t = n?.templateId ? ctx.content.npc(n.templateId) : undefined
  // only enemies trained for it (tagged 'dodges'), otherwise every chromed boss becomes bulletproof
  if (!t || t.stats.REF < DODGE_REF || !t.behavior.includes('dodges')) return null
  return (t.skills.Evasion ?? t.stats.DEX) + rollD10Exploding(ctx.rng).total
}
