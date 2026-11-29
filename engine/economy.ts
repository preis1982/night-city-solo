// Money, inventory, shopping, rent and paid downtime. House rules; tune the numbers here.
import { roll } from './dice'
import type { ContentRegistry } from './content/registry'
import type { Item } from './content/schema'
import type { Rng } from './rng'
import type { GameEvent, GameState, InventoryItem, VendorType } from './types'
import { execStipend, fixerDiscount, techRepairFactor } from './roles'
import { shopsClosed } from './city'
import { onRules, R } from './rules'

export let SELL_RATE = 0.5
export let CLINIC_COST_PER_DAY = 150
export let ARMOR_REPAIR_COST_PER_SP = 20
export const MAX_GIG_PAYMENT = 50_000
export const DEFAULT_LIFESTYLE = { name: 'Cube hotel', rent: 500 }

export class EconomyError extends Error {}

const AVAIL = ['everywhere', 'street', 'specialist', 'rare'] as const
export let BLACK_MARKET_MARKUP = 1.25
onRules((r) => { SELL_RATE = r.economy.sellRate; CLINIC_COST_PER_DAY = r.economy.clinicPerDay; ARMOR_REPAIR_COST_PER_SP = r.economy.repairPerSp; BLACK_MARKET_MARKUP = r.economy.blackMarketMarkup })

/** An item's list price under the current rules (exact override, else the catalog price × the price scale). */
export function basePrice(item: Item) {
  const r = R().economy
  return r.prices[item.id] ?? Math.round(item.price * r.priceScale)
}

/** Does this kind of vendor stock this item? ('anywhere' = a campaign that doesn't track places) */
export function sells(v: VendorType | 'anywhere' | undefined, item: Item): boolean {
  if (!v || item.kind === 'loot') return false
  if (v === 'anywhere') return true
  if (v === 'both') return sells('general', item) || sells('ripperdoc', item)
  // ripperdocs: chrome and medical supplies (no street drugs, no guns)
  if (v === 'ripperdoc') return item.kind === 'cyberware' || (item.kind === 'consumable' && !item.drug)
  if (item.kind === 'cyberware') return false
  const a = AVAIL.indexOf(item.availability)
  if (v === 'general') return (['consumable', 'gear', 'ammo'].includes(item.kind) && a <= 1) || (['weapon', 'armor'].includes(item.kind) && a === 0)
  if (v === 'gunshop') return ['weapon', 'armor', 'ammo', 'explosive'].includes(item.kind) && a <= 2
  return true // black market: anything but chrome, even the rare stuff
}

/**
 * Where can the character buy things right now? Not mid-fight, not while sneaking.
 * If the campaign tracks places, the current place needs a vendor; campaigns without places can shop anywhere.
 */
export function shopAccess(s: GameState): { vendor?: VendorType | 'anywhere', general: boolean, ripperdoc: boolean, markup: number, reason?: string, place?: string } {
  if (s.combat) return { general: false, ripperdoc: false, markup: 1, reason: 'No shopping in the middle of a fight' }
  if (s.stealth?.status === 'active') return { general: false, ripperdoc: false, markup: 1, reason: "You're sneaking: no shopping now" }
  if (s.netrun?.status === 'active') return { general: false, ripperdoc: false, markup: 1, reason: "You're jacked in: jack out first" }
  if (shopsClosed(s)) return { general: false, ripperdoc: false, markup: 1, reason: 'Closed for the night (black markets never close)', place: s.locations.find(l => l.id === s.locationId)?.name }
  if (!s.locationId) return { vendor: 'anywhere', general: true, ripperdoc: true, markup: 1 }
  const here = s.locations.find(l => l.id === s.locationId)
  const v = here?.vendor
  return {
    vendor: v,
    general: !!v && v !== 'ripperdoc',
    ripperdoc: v === 'ripperdoc' || v === 'both',
    markup: v === 'blackmarket' ? BLACK_MARKET_MARKUP : 1,
    place: here?.name,
    reason: v ? undefined : `Nobody sells anything at ${here?.name ?? 'this place'}: find a shop, a market or a ripperdoc`,
  }
}

/** What an item costs here (black-market markup, Fixer discount). */
export function priceHere(s: GameState, item: Item) {
  return Math.round(basePrice(item) * shopAccess(s).markup * (1 - fixerDiscount(s)))
}

export interface EconCtx {
  s: GameState
  rng: Rng
  content: ContentRegistry
  events: GameEvent[]
  newId: (prefix: string) => string
}

export function changeMoney(ctx: EconCtx, amount: number, reason: string) {
  if (!amount) return
  const before = ctx.s.pc.eddies ?? 0
  ctx.s.pc.eddies = before + amount
  ctx.events.push({ type: 'MoneyChanged', amount, reason, balance: ctx.s.pc.eddies })
}

/** Add something to the inventory (stacks with an identical entry). Weapons go to the weapon list instead. */
export function gainItem(ctx: EconCtx, itemId: string | undefined, name: string, qty: number, reason: string) {
  const def = itemId ? ctx.content.item(itemId) : undefined
  const pc = ctx.s.pc
  pc.inventory ??= []
  if (def?.kind === 'weapon' && def.weapon) {
    for (let i = 0; i < qty; i++) pc.weapons.push({ ...def.weapon })
    ctx.events.push({ type: 'ItemGained', name: def.name, qty, reason })
    return
  }
  const existing = pc.inventory.find(i => (itemId ? i.itemId === itemId : i.name.toLowerCase() === name.toLowerCase()) && !i.equipped)
  if (existing) existing.qty += qty
  // a found (not installed) implant is just valuable loot in the bag
  else pc.inventory.push({ id: ctx.newId('i'), itemId: def?.id, name: def?.name ?? name, kind: !def || def.kind === 'cyberware' ? 'loot' : def.kind, qty, equipped: false })
  ctx.events.push({ type: 'ItemGained', name: def?.name ?? name, qty, reason })
}

export function loseItem(ctx: EconCtx, invId: string, qty: number, reason: string) {
  const inv = (ctx.s.pc.inventory ?? []).find(i => i.id === invId)
  if (!inv) throw new EconomyError(`No item ${invId}`)
  const n = Math.min(qty, inv.qty)
  inv.qty -= n
  if (inv.qty <= 0) ctx.s.pc.inventory = ctx.s.pc.inventory!.filter(i => i !== inv)
  ctx.events.push({ type: 'ItemLost', name: inv.name, qty: n, reason })
}

function def(ctx: EconCtx, inv: InventoryItem): Item | undefined {
  return inv.itemId ? ctx.content.item(inv.itemId) : undefined
}

export function buy(ctx: EconCtx, itemId: string, qty: number) {
  const item = ctx.content.item(itemId)
  if (!item) throw new EconomyError(`Unknown item ${itemId}`)
  if (item.kind === 'cyberware') throw new EconomyError(`${item.name} has to be installed by a ripperdoc`)
  const access = shopAccess(ctx.s)
  if (!access.vendor) throw new EconomyError(access.reason ?? `Nobody here sells ${item.name}`)
  if (!sells(access.vendor, item)) throw new EconomyError(`Nobody at ${access.place ?? 'this place'} sells ${item.name}${item.availability === 'rare' ? ' (try a black market)' : ''}`)
  const cost = priceHere(ctx.s, item) * qty
  if ((ctx.s.pc.eddies ?? 0) < cost) throw new EconomyError(`Not enough eddies: ${item.name} ×${qty} costs ${cost}eb, you have ${ctx.s.pc.eddies ?? 0}eb`)
  changeMoney(ctx, -cost, `bought ${item.name}${qty > 1 ? ` ×${qty}` : ''}`)
  gainItem(ctx, item.id, item.name, qty, 'bought')
}

export function sell(ctx: EconCtx, invId: string, qty: number) {
  const access = shopAccess(ctx.s)
  if (!access.general && !access.ripperdoc) throw new EconomyError(access.reason ?? 'Nobody here buys anything')
  const inv = (ctx.s.pc.inventory ?? []).find(i => i.id === invId)
  if (!inv) throw new EconomyError(`No item ${invId}`)
  if (inv.equipped) throw new EconomyError(`Take off the ${inv.name} first`)
  const n = Math.min(qty, inv.qty)
  const d = def(ctx, inv)
  const price = Math.floor((d ? basePrice(d) : 20) * SELL_RATE) * n
  loseItem(ctx, invId, n, 'sold')
  changeMoney(ctx, price, `sold ${inv.name}${n > 1 ? ` ×${n}` : ''}`)
}

/** Use a consumable: heals its dice. */
export function useItem(ctx: EconCtx, invId: string) {
  const inv = (ctx.s.pc.inventory ?? []).find(i => i.id === invId)
  if (!inv) throw new EconomyError(`No item ${invId}`)
  const d = def(ctx, inv)
  if (inv.kind === 'consumable' && d?.drug) return takeDrug(ctx, inv, d)
  if (inv.kind !== 'consumable' || !d?.heal) throw new EconomyError(`${inv.name} can't be used like that`)
  const pc = ctx.s.pc
  if (pc.hp < 1) throw new EconomyError(`${pc.name} is dying: stabilize first`)
  if (pc.hp >= pc.maxHp) throw new EconomyError(`${pc.name} is not hurt`)
  loseItem(ctx, invId, 1, 'used')
  const before = pc.hp
  pc.hp = Math.min(pc.maxHp, pc.hp + roll(ctx.rng, d.heal).total)
  ctx.events.push({ type: 'Healed', source: 'first aid', amount: pc.hp - before, hpAfter: pc.hp, maxHp: pc.maxHp })
}

/** A drug: bonus for the rest of this scene, then a crash in the next one. Some are habit-forming (Humanity). */
function takeDrug(ctx: EconCtx, inv: InventoryItem, d: Item) {
  const drug = d.drug!
  const pc = ctx.s.pc
  const scene = ctx.s.scene?.no ?? 0
  pc.buffs = (pc.buffs ?? []).filter(b => !(b.name === d.name && b.scene === scene))
  pc.buffs.push({ name: d.name, skills: drug.skills, value: drug.value, scene, crash: drug.crash })
  loseItem(ctx, inv.id, 1, 'used')
  const habit = drug.habit > 0 && ctx.rng.die(10) <= drug.habit
  if (habit) pc.humanity = (pc.humanity ?? pc.stats.EMP * 10) - 1
  ctx.events.push({ type: 'DrugTaken', name: d.name, skills: drug.skills, value: drug.value, habit })
}

/** Drug bonuses (and crashes) that apply to a skill right now. */
export function drugBonus(s: GameState, skill: string): { value: number, from?: string } {
  const scene = s.scene?.no ?? 0
  let value = 0
  const from: string[] = []
  for (const b of s.pc.buffs ?? []) {
    if (b.scene !== scene) continue
    if (b.skills.includes('*') || b.skills.some(k => k.toLowerCase() === skill.toLowerCase())) { value += b.value; from.push(b.name) }
  }
  return { value, from: from.join(' + ') || undefined }
}

/** A new scene: highs wear off, crashes set in (for one scene). */
export function sceneChangedForBuffs(s: GameState, events: GameEvent[], newScene: number) {
  const next: NonNullable<GameState['pc']['buffs']> = []
  for (const b of s.pc.buffs ?? []) {
    if (b.scene === newScene) { next.push(b); continue }
    if (b.value > 0 && b.crash > 0) {
      next.push({ name: `${b.name} crash`, skills: ['*'], value: -b.crash, scene: newScene, crash: 0 })
      events.push({ type: 'DrugCrash', name: b.name, penalty: b.crash })
    }
  }
  s.pc.buffs = next
}

/** Equip armor: it replaces your current SP (the old set goes back into the bag). */
export function equipArmor(ctx: EconCtx, invId: string) {
  if (ctx.s.combat) throw new EconomyError("No time to change armor mid-fight")
  const pc = ctx.s.pc
  const inv = (pc.inventory ?? []).find(i => i.id === invId)
  const d = inv && def(ctx, inv)
  if (!inv || inv.kind !== 'armor' || !d?.sp) throw new EconomyError("That isn't armor")
  for (const other of pc.inventory ?? []) if (other.kind === 'armor') other.equipped = false
  if (inv.qty > 1) {
    inv.qty -= 1
    pc.inventory!.push({ ...inv, id: ctx.newId('i'), qty: 1, equipped: true })
  }
  else inv.equipped = true
  pc.armor = { ...d.sp }
  pc.armorMax = { ...d.sp }
  ctx.events.push({ type: 'ItemEquipped', name: inv.name, detail: `SP head ${d.sp.head} / body ${d.sp.body}` })
}

/** Total skill bonus from carried gear (best single item per skill). */
export function gearBonus(s: GameState, content: ContentRegistry | undefined, skill: string): { value: number, from?: string } {
  if (!content) return { value: 0 }
  let best: { value: number, from?: string } = { value: 0 }
  for (const inv of s.pc.inventory ?? []) {
    const d = inv.itemId ? content.item(inv.itemId) : undefined
    if (d?.bonus && d.bonus.skill.toLowerCase() === skill.toLowerCase() && d.bonus.value > best.value) best = { value: d.bonus.value, from: d.name }
  }
  return best
}

/** Charge rent for every 1st-of-the-month crossed between two dates (exclusive of `from`). */
export function chargeRent(ctx: EconCtx, from: string, to: string) {
  const pc = ctx.s.pc
  const life = pc.lifestyle ?? DEFAULT_LIFESTYLE
  const start = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`)
  const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1))
  for (; d <= end; d.setUTCMonth(d.getUTCMonth() + 1)) {
    const month = d.toISOString().slice(0, 7)
    const stipend = execStipend(ctx.s)
    if (stipend) changeMoney(ctx, stipend, `expense account for ${d.toISOString().slice(0, 7)}`)
    const short = (pc.eddies ?? 0) < life.rent
    changeMoney(ctx, -life.rent, `rent for ${month} (${life.name})`)
    if (short) ctx.events.push({ type: 'DebtWarning', balance: pc.eddies ?? 0, reason: `couldn't cover rent for ${month}` })
  }
}

export function clinicCost(days: number) { return days * CLINIC_COST_PER_DAY }
export function repairCost(s: GameState) {
  const max = s.pc.armorMax ?? s.pc.armor
  return Math.round(((max.head - s.pc.armor.head) + (max.body - s.pc.armor.body)) * ARMOR_REPAIR_COST_PER_SP * techRepairFactor(s))
}
