// World model: plot, factions, NPCs, locations and threads, created once per campaign and tracked as play goes on.
import { z } from 'zod'
import { ATTITUDES, type Attitude, type GameEvent, type GameState, type Location, type Npc, type Thread } from './types'

const Key = z.string().min(1).max(40)
/** Long LLM text is trimmed, not rejected: losing a 90 s world generation over a few characters is worse. */
const clip = (max: number) => (v: unknown) => (typeof v === 'string' && v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v)
const Txt = (max = 400) => z.preprocess(clip(max), z.string().max(max)).default('')
const Name = (max = 80) => z.preprocess(clip(max), z.string().min(1).max(max))
const AttitudeSchema = z.enum(ATTITUDES as [Attitude, ...Attitude[]])

/** What the world generator produces. Entities reference each other by `key`. */
export const WorldInputSchema = z.object({
  premise: Name(1200),
  tone: Txt(200),
  factions: z.array(z.object({
    key: Key, name: Name(), kind: Txt(60), goal: Txt(), attitude: AttitudeSchema.default('neutral'),
    leader: Key.optional(), secret: Txt(), known: z.boolean().default(true),
  })).max(8).default([]),
  locations: z.array(z.object({
    key: Key, name: Name(), district: Txt(60), description: Txt(),
  })).min(1).max(12),
  npcs: z.array(z.object({
    key: Key, name: Name(), role: Txt(80), description: Txt(),
    plotRole: z.enum(['key', 'big-bad', 'contact', 'minor']).default('minor'),
    faction: Key.optional(), location: Key.optional(), attitude: AttitudeSchema.default('neutral'),
    secret: Txt(), known: z.boolean().default(false),
  })).max(16).default([]),
  bigBad: z.object({ kind: z.enum(['npc', 'faction']), key: Key }),
  plot: z.object({
    title: Name(120), summary: Txt(800), goal: Txt(600),
    stages: z.array(Name(600)).min(2).max(6),
    npcs: z.array(Key).default([]), locations: z.array(Key).default([]), factions: z.array(Key).default([]),
  }),
  sideThreads: z.array(z.object({
    title: Name(120), summary: Txt(600), goal: Txt(600), reward: Txt(200), plotLink: Txt(600),
    giver: Key.optional(), npcs: z.array(Key).default([]), locations: z.array(Key).default([]), factions: z.array(Key).default([]),
    known: z.boolean().default(true),
  })).max(6).default([]),
  opening: z.object({ title: Name(160), intent: Txt(400), location: Key }),
})
export type WorldInput = z.infer<typeof WorldInputSchema>

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'x'

export interface WorldCtx {
  s: GameState
  events: GameEvent[]
}

/** Build the world into state. Returns warnings for dropped references (never throws on bad refs). */
export function createWorld(ctx: WorldCtx, w: WorldInput): { warnings: string[], openingLocationId?: string } {
  const s = ctx.s
  if (s.world) throw new Error('This campaign already has a world')
  const warnings: string[] = []
  const used = new Set<string>([...s.npcs.map(n => n.id), ...s.threads.map(t => t.id)])
  const mkId = (prefix: string, key: string) => {
    let id = `${prefix}-${slug(key)}`
    for (let i = 2; used.has(id); i++) id = `${prefix}-${slug(key)}-${i}`
    used.add(id)
    return id
  }
  const fac = new Map<string, string>()
  const loc = new Map<string, string>()
  const npc = new Map<string, string>()
  const ref = (map: Map<string, string>, key: string | undefined, what: string) => {
    if (!key) return undefined
    const id = map.get(key)
    if (!id) warnings.push(`unknown ${what} "${key}"`)
    return id
  }
  const refs = (map: Map<string, string>, keys: string[], what: string) => keys.map(k => ref(map, k, what)).filter((x): x is string => !!x)

  for (const l of w.locations) {
    const id = mkId('l', l.key)
    loc.set(l.key, id)
    s.locations.push({ id, name: l.name, district: l.district, description: l.description, visited: false, notes: [] })
  }
  for (const f of w.factions) fac.set(f.key, mkId('f', f.key))
  for (const n of w.npcs) npc.set(n.key, mkId('n', n.key))

  for (const f of w.factions) {
    s.factions.push({
      id: fac.get(f.key)!, name: f.name, kind: f.kind, goal: f.goal, attitude: f.attitude,
      leaderId: ref(npc, f.leader, 'npc'), notes: [], secret: f.secret || undefined, known: f.known,
    })
  }
  for (const n of w.npcs) {
    const p: Npc = {
      id: npc.get(n.key)!, name: n.name, role: n.role, description: n.description, notes: [],
      plotRole: n.plotRole, factionId: ref(fac, n.faction, 'faction'), locationId: ref(loc, n.location, 'location'),
      attitude: n.attitude, secret: n.secret || undefined, known: n.known, status: 'active', hostile: false,
    }
    s.npcs.push(p)
  }

  const bigBadId = w.bigBad.kind === 'npc' ? npc.get(w.bigBad.key) : fac.get(w.bigBad.key)
  if (!bigBadId) throw new Error(`Big bad "${w.bigBad.key}" is not one of the generated ${w.bigBad.kind === 'npc' ? 'NPCs' : 'factions'}`)
  if (w.bigBad.kind === 'npc') s.npcs.find(n => n.id === bigBadId)!.plotRole = 'big-bad'

  const plotId = mkId('t', 'main')
  const main: Thread = {
    id: plotId, title: w.plot.title, status: 'open', progress: 0, notes: [], kind: 'main',
    summary: w.plot.summary, goal: w.plot.goal, stages: w.plot.stages, known: true,
    npcIds: refs(npc, w.plot.npcs, 'npc'), locationIds: refs(loc, w.plot.locations, 'location'), factionIds: refs(fac, w.plot.factions, 'faction'),
  }
  s.threads.push(main)
  for (const t of w.sideThreads) {
    s.threads.push({
      id: mkId('t', t.title), title: t.title, status: 'open', progress: 0, notes: [], kind: 'side',
      summary: t.summary, goal: t.goal, reward: t.reward || undefined, plotLink: t.plotLink || undefined,
      giverId: ref(npc, t.giver, 'npc'), npcIds: refs(npc, t.npcs, 'npc'), locationIds: refs(loc, t.locations, 'location'),
      factionIds: refs(fac, t.factions, 'faction'), known: t.known,
    })
  }

  s.world = { premise: w.premise, tone: w.tone, bigBad: { kind: w.bigBad.kind, id: bigBadId }, plotThreadId: plotId }
  ctx.events.push({ type: 'WorldCreated', premise: w.premise, factions: w.factions.length, npcs: w.npcs.length, locations: w.locations.length, threads: 1 + w.sideThreads.length })
  return { warnings, openingLocationId: loc.get(w.opening.location) }
}

// ---- tracking helpers used by actions ----

const PRESENCE = /\b(here|present|there|around|inside|in|at|home|waiting|available|show(s|ed)? up|turn(s|ed)? up)\b/i

/** NPCs that an oracle answered "No" about being present this turn (e.g. "Is Mara in the atrium?" → No). */
export function deniedPresence(events: GameEvent[], npcs: Npc[]): Set<string> {
  const out = new Set<string>()
  for (const e of events) {
    if (e.type !== 'OracleAsked' || e.answer !== 'no' || !PRESENCE.test(e.question)) continue
    const q = e.question.toLowerCase()
    for (const n of npcs) {
      const first = n.name.toLowerCase().split(/\s+/).find(w => w.length >= 3 && !['the', 'doc', 'mr', 'mrs', 'ms'].includes(w))
      if (first && new RegExp(`\\b${first.replace(/[^a-z0-9]/g, '')}\\b`).test(q)) out.add(n.id)
    }
  }
  return out
}

export function findLocation(s: GameState, id: string): Location | undefined {
  return s.locations.find(l => l.id === id)
}

export function enterLocation(ctx: WorldCtx, id: string) {
  const l = findLocation(ctx.s, id)
  if (!l) throw new Error(`No location ${id}`)
  const firstVisit = !l.visited
  l.visited = true
  ctx.s.locationId = id
  ctx.events.push({ type: 'LocationEntered', id, name: l.name, firstVisit })
}

/** Compact "what the GM needs to know right now" text: where we are, who's here, what can be done here. */
export function worldBrief(s: GameState, opts: { secrets: boolean }): string {
  if (!s.world && !s.locations.length) return ''
  const out: string[] = []
  const npcName = (id?: string) => s.npcs.find(n => n.id === id)?.name
  const facName = (id?: string) => s.factions.find(f => f.id === id)?.name
  const locName = (id?: string) => s.locations.find(l => l.id === id)?.name
  if (s.world) {
    out.push(`PREMISE: ${s.world.premise}${s.world.tone ? ` (tone: ${s.world.tone})` : ''}`)
    if (opts.secrets) {
      const bb = s.world.bigBad.kind === 'npc' ? npcName(s.world.bigBad.id) : facName(s.world.bigBad.id)
      out.push(`BIG BAD (secret unless revealed): ${bb}`)
    }
  }
  const here = s.locations.find(l => l.id === s.locationId)
  if (here) {
    out.push(`CURRENT LOCATION: ${here.name}${here.district ? `, ${here.district}` : ''} [id ${here.id}] — ${here.description}${here.notes.length ? ` | earlier: ${here.notes.slice(-3).join('; ')}` : ''}`)
    const regulars = s.npcs.filter(n => n.locationId === here.id && n.status !== 'dead' && n.status !== 'fled')
    if (regulars.length) out.push(`USUALLY FOUND HERE: ${regulars.map(n => `${n.name}${n.role ? ` (${n.role})` : ''}${n.known ? '' : ' — not met yet'}`).join('; ')}`)
    const resolvable = s.threads.filter(t => t.status === 'open' && t.locationIds?.includes(here.id) && (t.known !== false || opts.secrets))
    if (resolvable.length) out.push(`THREADS THAT CAN MOVE FORWARD HERE: ${resolvable.map(t => `"${t.title}" — ${t.goal || t.summary || ''}`).join('; ')}`)
  }
  const open = s.threads.filter(t => t.status === 'open' && (t.known !== false || opts.secrets))
  if (open.length) {
    out.push('THREADS:\n' + open.map((t) => {
      const stage = t.stages?.length ? ` [stage ${Math.min(t.progress, t.stages.length - 1) + 1}/${t.stages.length}: ${t.stages[Math.min(t.progress, t.stages.length - 1)]}]` : ''
      const who = [...new Set([t.giverId, ...(t.npcIds ?? [])])].map(npcName).filter(Boolean).join(', ')
      const where = (t.locationIds ?? []).map(locName).filter(Boolean).join(', ')
      const link = opts.secrets && t.plotLink ? ` | ties to plot: ${t.plotLink}` : ''
      return `- ${t.kind === 'main' ? 'MAIN' : 'side'} "${t.title}" [id ${t.id}]${stage}${t.known === false ? ' (player unaware)' : ''} goal: ${t.goal || '?'}${who ? ` | people: ${who}` : ''}${where ? ` | places: ${where}` : ''}${link}`
    }).join('\n'))
  }
  const key = s.npcs.filter(n => n.plotRole && n.plotRole !== 'minor' && n.status !== 'dead' && (n.known || opts.secrets))
  if (key.length) {
    out.push('KEY PEOPLE:\n' + key.map(n => `- ${n.name} [id ${n.id}] ${n.role ?? ''}${n.factionId ? `, ${facName(n.factionId)}` : ''}${n.locationId ? `, usually at ${locName(n.locationId)}` : ''}; attitude ${n.attitude ?? 'neutral'}${n.known ? '' : ' (not met)'}${opts.secrets && n.secret ? ` | SECRET: ${n.secret}` : ''}${n.notes.length ? ` | ${n.notes.slice(-2).join('; ')}` : ''}`).join('\n'))
  }
  if (s.factions.length) {
    out.push('FACTIONS: ' + s.factions.filter(f => f.known || opts.secrets).map(f => `${f.name} (${f.kind}; ${f.attitude} to the player; wants: ${f.goal})`).join('; '))
  }
  return out.join('\n')
}
