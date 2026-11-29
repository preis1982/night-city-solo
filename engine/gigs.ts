// The gig loop (house design): fixers post jobs, you take one, do it your way, get paid (or stiffed),
// and your street reputation decides what gets offered next.
import type { ContentRegistry } from './content/registry'
import type { GigTemplate } from './content/schema'
import { addDays } from './healing'
import type { Rng } from './rng'
import type { GameEvent, GameState, GigOffer, Thread } from './types'

export const REP_MAX = 10
export const OFFERS_PER_BOARD = 3
/** each point of reputation adds this much to the pay */
export const PAY_PER_REP = 0.1
/** chance in 6 that a client stiffs you, by risk */
export const STIFF_CHANCE: Record<number, number> = { 1: 0, 2: 1, 3: 1 }

const CLIENTS = ['a nervous corp middle-manager', 'a bar owner with a grudge', 'a nomad family', 'a street doc', 'an anonymous voice on a burner', 'a media with a story', 'a gang that needs deniability', 'a retired solo', 'a factory foreman', 'a club owner']
const PLACES = ['a parking structure', 'a shuttered clinic', 'the old rail yard', 'a capsule hotel', 'a noodle bar', 'a corp satellite office', 'a squat in a dead mall', 'the night market', 'a dockside warehouse', 'a rooftop garden']

export class GigError extends Error {}

export const rep = (s: GameState) => s.pc.rep ?? 0

function pick<T>(rng: Rng, xs: readonly T[]): T { return xs[Math.floor(rng.next() * xs.length)]! }

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

function fill(text: string, vars: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? k)
}

/** Post fresh offers (once per in-game day). Riskier work shows up as reputation grows. */
export function postBoard(s: GameState, content: ContentRegistry, rng: Rng, events: GameEvent[], newId: (p: string) => string) {
  if (s.combat) throw new GigError('Not in the middle of a fight')
  if (s.gigBoardDate === s.date && (s.gigOffers ?? []).length) throw new GigError('No new work today: check back tomorrow')
  const r = rep(s)
  const pool = [...content.gigs.values()].map(g => g.item).filter(g => g.minRep <= r + 1)
  if (!pool.length) throw new GigError('No gig templates loaded')
  const offers: GigOffer[] = []
  const used = new Set<string>()
  for (let i = 0; i < OFFERS_PER_BOARD && used.size < pool.length; i++) {
    let g = pick(rng, pool)
    for (let k = 0; k < 10 && used.has(g.id); k++) g = pick(rng, pool)
    if (used.has(g.id)) break
    used.add(g.id)
    offers.push(makeOffer(s, g, rng, newId))
  }
  s.gigOffers = offers
  s.gigBoardDate = s.date
  events.push({ type: 'GigsPosted', offers: offers.map(o => ({ id: o.id, title: o.title, pay: o.pay, risk: o.risk })) })
}

function makeOffer(s: GameState, g: GigTemplate, rng: Rng, newId: (p: string) => string): GigOffer {
  const vars: Record<string, string> = { client: pick(rng, CLIENTS), place: pick(rng, s.locations.length ? s.locations.map(l => l.name) : PLACES) }
  for (const [k, list] of Object.entries(g.pools)) vars[k] = pick(rng, list)
  // pay: base, +10% per rep point, ±20% haggle room
  const pay = Math.round(g.pay * (1 + PAY_PER_REP * rep(s)) * (0.8 + rng.next() * 0.4) / 10) * 10
  return {
    id: newId('g'), templateId: g.id, title: cap(fill(g.title, vars)), summary: cap(fill(g.summary, vars)), goal: cap(fill(g.goal, vars)),
    client: vars.client!, risk: g.risk, pay, days: g.days, vars, expires: addDays(s.date, 2),
  }
}

/** Take a job: it becomes a thread with steps, a deadline and pay on completion. */
export function acceptGig(s: GameState, content: ContentRegistry, offerId: string, events: GameEvent[], newId: (p: string) => string): Thread {
  const o = (s.gigOffers ?? []).find(x => x.id === offerId)
  if (!o) throw new GigError('That offer is gone')
  const g = content.gig(o.templateId)
  if (!g) throw new GigError(`Unknown gig ${o.templateId}`)
  if (s.threads.filter(t => t.gig && t.status === 'open').length >= 3) throw new GigError('Three jobs at once is how people die: finish one first')
  const t: Thread = {
    id: newId('t'), title: o.title, status: 'open', progress: 0, notes: [], kind: 'side', known: true,
    summary: `${o.summary} (client: ${o.client})`, goal: o.goal, pay: o.pay, deadline: addDays(s.date, o.days),
    requirement: o.goal,
    gig: { client: o.client, risk: o.risk, templateId: o.templateId },
    fallout: g.fallout ? { title: fill(g.fallout.title, o.vars), summary: fill(g.fallout.summary, o.vars), goal: fill(g.fallout.goal, o.vars) } : undefined,
    steps: g.steps.map((st, i) => ({
      id: `s${i + 1}`, title: fill(st.title, o.vars), critical: st.critical, status: 'open' as const,
      paths: st.paths.map((p, j) => ({ id: `p${j + 1}`, status: 'open' as const, ...p, text: fill(p.text, o.vars), item: p.item ? fill(p.item, o.vars) : undefined })),
    })),
  }
  if (s.locationId) t.locationIds = [s.locationId]
  s.threads.push(t)
  s.gigOffers = (s.gigOffers ?? []).filter(x => x.id !== offerId)
  events.push({ type: 'GigAccepted', id: t.id, title: t.title, pay: o.pay, deadline: t.deadline! })
  return t
}

export function changeRep(s: GameState, events: GameEvent[], delta: number, reason: string) {
  const before = rep(s)
  s.pc.rep = Math.max(0, Math.min(REP_MAX, before + delta))
  if (s.pc.rep !== before) events.push({ type: 'RepChanged', from: before, to: s.pc.rep, reason })
}

/** Called when a gig thread is completed, before payment: does the client pay up? Returns the amount actually paid. */
export function settleGig(s: GameState, t: Thread, rng: Rng, events: GameEvent[]): { paid: number, stiffed: boolean } {
  const risk = t.gig?.risk ?? 1
  const stiffed = rng.die(6) <= (STIFF_CHANCE[risk] ?? 0)
  changeRep(s, events, risk >= 3 ? 2 : 1, `delivered: ${t.title}`)
  if (!stiffed) return { paid: t.pay ?? 0, stiffed: false }
  events.push({ type: 'GigStiffed', id: t.id, title: t.title, client: t.gig?.client ?? 'the client', owed: Math.ceil((t.pay ?? 0) / 2) })
  return { paid: Math.floor((t.pay ?? 0) / 2), stiffed: true }
}
