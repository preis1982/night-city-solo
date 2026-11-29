// Cyberware & Humanity: this app's own house rules. Chrome makes you better and costs you yourself.
import { roll } from './dice'
import type { ContentRegistry } from './content/registry'
import type { Item } from './content/schema'
import type { Rng } from './rng'
import type { GameEvent, GameState } from './types'
import { basePrice, shopAccess } from './economy'
import { humanityFromStats, onRules } from './rules'

export let THERAPY_COST_PER_DAY = 200
export let PERMANENT_LOSS_PER_IMPLANT = 2
onRules((r) => { THERAPY_COST_PER_DAY = r.humanity.therapyPerDay; PERMANENT_LOSS_PER_IMPLANT = r.humanity.permanentLossPerImplant })
export const HUMANITY_THRESHOLDS = [
  { below: 40, state: 'cold' as const, text: 'the chrome is getting to them: colder, more detached' },
  { below: 20, state: 'edge' as const, text: 'on the edge: flashes of rage, people feel like objects' },
  { below: 1, state: 'cyberpsycho' as const, text: 'CYBERPSYCHOSIS: the person is gone, only the machine is left' },
]
export type HumanityState = 'stable' | 'cold' | 'edge' | 'cyberpsycho'

export class CyberError extends Error {}

export interface CyberCtx {
  s: GameState
  rng: Rng
  content: ContentRegistry
  events: GameEvent[]
  newId: (prefix: string) => string
}

export const humanityMax = (s: GameState) => humanityFromStats(s.pc.stats)
export const humanity = (s: GameState) => s.pc.humanity ?? humanityMax(s)
/** Therapy can't restore what the implants permanently took. */
export const humanityCeiling = (s: GameState) => Math.max(0, humanityMax(s) - (s.pc.cyberware ?? []).length * PERMANENT_LOSS_PER_IMPLANT)
export function humanityState(s: GameState): HumanityState {
  const h = humanity(s)
  return h < 1 ? 'cyberpsycho' : h < 20 ? 'edge' : h < 40 ? 'cold' : 'stable'
}
/** EMP is capped by what's left of your humanity. */
export const effectiveEmp = (s: GameState) => Math.min(s.pc.stats.EMP, Math.floor(humanity(s) / 10))

const installed = (s: GameState, content: ContentRegistry | undefined): Item[] =>
  (s.pc.cyberware ?? []).map(c => (c.itemId && content ? content.item(c.itemId) : undefined)).filter((x): x is Item => !!x)

export function cyberSkillBonus(s: GameState, content: ContentRegistry | undefined, skill: string): { value: number, from?: string } {
  let best: { value: number, from?: string } = { value: 0 }
  for (const it of installed(s, content)) {
    for (const b of it.cyber?.skills ?? []) if (b.skill.toLowerCase() === skill.toLowerCase() && b.value > best.value) best = { value: b.value, from: it.name }
  }
  return best
}
export const ignoresWoundPenalty = (s: GameState, content: ContentRegistry | undefined) => installed(s, content).some(i => i.cyber?.ignoreWoundPenalty)

function setHumanity(ctx: CyberCtx, next: number, reason: string) {
  const before = humanity(ctx.s)
  const prevState = humanityState(ctx.s)
  ctx.s.pc.humanity = next
  ctx.events.push({ type: 'HumanityChanged', amount: next - before, humanity: next, max: humanityMax(ctx.s), reason })
  const now = humanityState(ctx.s)
  if (now !== prevState) {
    const t = HUMANITY_THRESHOLDS.find(x => x.state === now)
    ctx.events.push({ type: 'HumanityThreshold', state: now, text: t?.text ?? 'back from the edge' })
  }
}

/** Install an implant at a ripperdoc: pay, roll Humanity loss, apply its effects. */
export function install(ctx: CyberCtx, itemId: string) {
  const s = ctx.s
  if (s.combat) throw new CyberError("A ripperdoc doesn't operate mid-fight")
  const access = shopAccess(s)
  if (!access.ripperdoc) throw new CyberError(access.reason && !access.general ? access.reason : `You need a ripperdoc for that${access.place ? `: there isn't one at ${access.place}` : ''}`)
  const item = ctx.content.item(itemId)
  if (!item || item.kind !== 'cyberware' || !item.cyber) throw new CyberError(`${item?.name ?? itemId} isn't cyberware`)
  if ((s.pc.cyberware ?? []).some(c => c.itemId === itemId)) throw new CyberError(`${item.name} is already installed`)
  const needs = item.cyber.upgrades ?? item.cyber.requires
  const base = needs ? (s.pc.cyberware ?? []).find(c => c.itemId === needs) : undefined
  if (needs && !base) throw new CyberError(`${item.name} needs ${ctx.content.item(needs)?.name ?? needs} installed first`)
  const price = basePrice(item)
  if ((s.pc.eddies ?? 0) < price) throw new CyberError(`${item.name} costs ${price}eb installed; you have ${s.pc.eddies ?? 0}eb`)
  s.pc.eddies = (s.pc.eddies ?? 0) - price
  ctx.events.push({ type: 'MoneyChanged', amount: -price, reason: `${item.name} installed`, balance: s.pc.eddies })
  // an upgrade replaces the old part (its effects go, no refund)
  if (item.cyber.upgrades && base) stripImplant(ctx, base)
  ;(s.pc.cyberware ??= []).push({ id: ctx.newId('c'), itemId, name: item.name })
  const c = item.cyber
  if (c.stat) s.pc.stats[c.stat.stat] += c.stat.value
  if (c.armorBody || c.armorHead) {
    s.pc.armorMax ??= { ...s.pc.armor }
    s.pc.armor = { head: s.pc.armor.head + (c.armorHead ?? 0), body: s.pc.armor.body + (c.armorBody ?? 0) }
    s.pc.armorMax = { head: s.pc.armorMax.head + (c.armorHead ?? 0), body: s.pc.armorMax.body + (c.armorBody ?? 0) }
  }
  if (c.weapon) s.pc.weapons.push({ ...c.weapon })
  const loss = Math.max(0, roll(ctx.rng, c.humanity).total)
  ctx.events.push({ type: 'CyberInstalled', name: item.name, humanityLoss: loss, effect: item.description })
  setHumanity(ctx, humanity(s) - loss, `${item.name} installed`)
}

/** Therapy during downtime: 1d6 Humanity per day, up to the ceiling. */
export function therapy(ctx: CyberCtx, days: number) {
  const ceiling = humanityCeiling(ctx.s)
  let gained = 0
  for (let i = 0; i < days; i++) gained += ctx.rng.die(6)
  const next = Math.min(ceiling, humanity(ctx.s) + gained)
  if (next > humanity(ctx.s)) setHumanity(ctx, next, `${days} day${days > 1 ? 's' : ''} of therapy`)
}

/** Have a ripperdoc take an implant out: costs 20% of its price, they buy the hardware back at 30%. Effects go; the permanent Humanity scar heals. */
export function removeImplant(ctx: CyberCtx, id: string) {
  const s = ctx.s
  if (s.combat) throw new CyberError("A ripperdoc doesn't operate mid-fight")
  if (!shopAccess(s).ripperdoc) throw new CyberError('You need a ripperdoc for that')
  const c = (s.pc.cyberware ?? []).find(x => x.id === id)
  if (!c) throw new CyberError(`No implant ${id}`)
  const item = c.itemId ? ctx.content.item(c.itemId) : undefined
  const refund = item ? Math.round(basePrice(item) * 0.3) - Math.round(basePrice(item) * 0.2) : 0
  stripImplant(ctx, c)
  s.pc.eddies = (s.pc.eddies ?? 0) + refund
  ctx.events.push({ type: 'MoneyChanged', amount: refund, reason: `${c.name} removed`, balance: s.pc.eddies })
  ctx.events.push({ type: 'CyberRemoved', name: c.name, refund })
}

/** Undo an implant's effects and take it off the list. */
function stripImplant(ctx: CyberCtx, c: { id: string, itemId?: string, name: string }) {
  const s = ctx.s
  const cy = c.itemId ? ctx.content.item(c.itemId)?.cyber : undefined
  if (cy?.stat) s.pc.stats[cy.stat.stat] -= cy.stat.value
  if (cy?.armorBody || cy?.armorHead) {
    s.pc.armor = { head: Math.max(0, s.pc.armor.head - (cy.armorHead ?? 0)), body: Math.max(0, s.pc.armor.body - (cy.armorBody ?? 0)) }
    if (s.pc.armorMax) s.pc.armorMax = { head: Math.max(0, s.pc.armorMax.head - (cy.armorHead ?? 0)), body: Math.max(0, s.pc.armorMax.body - (cy.armorBody ?? 0)) }
  }
  if (cy?.weapon) s.pc.weapons = s.pc.weapons.filter(w => w.name !== cy.weapon!.name)
  s.pc.cyberware = (s.pc.cyberware ?? []).filter(x => x.id !== c.id)
}
