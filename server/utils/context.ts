import { stepBrief } from '~~/engine/threads'
import { combatSummary } from '~~/engine/combat'
import { describeEvent } from '~~/engine/describe'
import { mapSummary } from '~~/engine/grid'
import type { GameState, Npc, Thread } from '~~/engine/types'
import type { ChatMessage } from './ollama'

// Context builder: every LLM call gets prioritised sections under a token budget.
// Lowest-priority sections are dropped first; `required` sections are never dropped.
// The last build of each call is kept per campaign for the inspector.

/** Includes the system prompt. The planner's system prompt (rules, table list, examples) is large by itself. */
export const BUDGET = { planner: 2600, narrator: 2600, bookkeeper: 1400, digest: 1800, threadplan: 1600 } as const
export type CallName = keyof typeof BUDGET

export interface Section {
  key: string
  text: string
  /** 1 (first to drop) … 10 (keep) */
  priority: number
  required?: boolean
}
export interface SectionReport { key: string, tokens: number, priority: number, kept: boolean, text: string }
export interface ContextReport {
  call: CallName
  budget: number
  tokens: number
  sections: SectionReport[]
  system: string
  /** filled in after the call */
  promptTokens?: number
  ms?: number
  at: string
}

/** Rough token estimate (~4 chars per token; measured against Ollama's own counts for qwen3.5). */
export const tokens = (t: string) => Math.ceil(t.length / 4)
const clip = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t)

/** Keep sections in their given order; drop the lowest priority until it fits. */
export function assemble(call: CallName, system: string, sections: Section[], budget: number = BUDGET[call]) {
  const live = sections.filter(s => s.text.trim())
  const kept = new Set(live.map(s => s.key))
  let total = tokens(system) + live.reduce((n, s) => n + tokens(s.text), 0)
  const droppable = live.filter(s => !s.required).sort((a, b) => a.priority - b.priority)
  for (const s of droppable) {
    if (total <= budget) break
    kept.delete(s.key)
    total -= tokens(s.text)
  }
  const user = live.filter(s => kept.has(s.key)).map(s => s.text).join('\n\n')
  const report: ContextReport = {
    call, budget, tokens: total, system, at: new Date().toISOString(),
    sections: live.map(s => ({ key: s.key, tokens: tokens(s.text), priority: s.priority, kept: kept.has(s.key), text: s.text })),
  }
  const messages: ChatMessage[] = [{ role: 'system', content: system }, { role: 'user', content: user }]
  return { messages, report }
}

// ---------- inspector store (in memory, last build per call) ----------

const last = new Map<string, Partial<Record<CallName, ContextReport>>>()
export function recordContext(campaignId: string, report: ContextReport, stats?: { promptTokens?: number, ms?: number }) {
  const entry = last.get(campaignId) ?? {}
  entry[report.call] = { ...report, promptTokens: stats?.promptTokens, ms: stats?.ms }
  last.set(campaignId, entry)
}
export const lastContexts = (campaignId: string) => last.get(campaignId) ?? {}

// ---------- who matters right now ----------

/** People in the current scene: seen/updated in it, or in the fight. Regulars of the place are separate. */
export function scenePresence(s: GameState) {
  const sceneNo = s.scene?.no
  const fighting = new Set(s.combat?.order.map(c => c.id) ?? [])
  const alive = (n: Npc) => n.status !== 'dead'
  const present = s.npcs.filter(n => alive(n) && (fighting.has(n.id) || (sceneNo !== undefined && n.lastSeenScene === sceneNo)))
  const presentIds = new Set(present.map(n => n.id))
  const regulars = s.npcs.filter(n => alive(n) && !presentIds.has(n.id) && s.locationId && n.locationId === s.locationId && n.status !== 'fled')
  return { present, regulars }
}

/** Threads that matter here: tied to this place or the people present, plus the main plot's current stage. */
export function relevantThreads(s: GameState, presentIds: Set<string>, opts: { secrets: boolean }) {
  const visible = (t: Thread) => t.status === 'open' && (opts.secrets || t.known !== false)
  const here = s.threads.filter(t => visible(t) && (
    t.id === s.world?.plotThreadId
    || (s.locationId && t.locationIds?.includes(s.locationId))
    || [t.giverId, ...(t.npcIds ?? [])].some(id => id && presentIds.has(id))
  ))
  const elsewhere = s.threads.filter(t => visible(t) && !here.includes(t))
  return { here, elsewhere }
}

// ---------- section builders shared by the calls ----------

const loc = (s: GameState, id?: string) => s.locations.find(l => l.id === id)
const fac = (s: GameState, id?: string) => s.factions.find(f => f.id === id)

export function pcSection(s: GameState, detail: 'short' | 'sheet'): string {
  const pc = s.pc
  const wound = pc.hp < 1 ? ' — DYING' : pc.hp <= pc.maxHp / 2 ? ' — seriously wounded' : ''
  const hum = pc.humanity ?? pc.stats.EMP * 10
  const humText = hum < 1 ? ', CYBERPSYCHO (lost to the chrome)' : hum < 20 ? ', humanity on the edge (rage flashes, people feel like objects)' : hum < 40 ? ', humanity slipping (cold, detached)' : ''
  const chrome = (pc.cyberware ?? []).length ? `, chrome: ${pc.cyberware!.map(c => c.name).join(', ')}` : ''
  const head = `NOW: ${s.date}, ${s.time ?? 'day'}${s.time === 'night' ? ' (most shops shut, streets dark: easier to sneak)' : ''}\nPLAYER CHARACTER: ${pc.name} (${pc.role} rank ${pc.roleRank ?? 4}), ${pc.hp}/${pc.maxHp} HP${wound}, armor ${pc.armor.head}/${pc.armor.body}, ${pc.eddies ?? 0} eddies${(pc.eddies ?? 0) < 0 ? ' (IN DEBT)' : ''}, street rep ${pc.rep ?? 0}/10${Object.entries(s.heat ?? {}).some(([, v]) => v > 0) ? `, HEAT: ${Object.entries(s.heat!).filter(([, v]) => v > 0).map(([k, v]) => `${k === 'cops' ? 'police' : s.factions.find(f => f.id === k)?.name ?? k} ${v}/10`).join(', ')}` : ''}${(s.crew ?? []).length ? `, crew: ${s.crew!.map(c => { const n = s.npcs.find(x => x.id === c.npcId); const perk = n?.templateId ? useContent().npc(n.templateId)?.ally?.perk : undefined; return n ? `${n.name}${perk ? ` (${perk})` : ''}` : '' }).filter(Boolean).join(', ')} (with the character, on their side: give them lines and moments)` : ''}${humText}${chrome}${pc.buffs?.length ? `, on drugs: ${pc.buffs.map(b => b.name).join(', ')}` : ''}${pc.confiscated?.length ? `, weapons confiscated` : ''}${s.gigOffers?.length ? `
GIGS ON OFFER: ${s.gigOffers.map(o => `"${o.title}" from ${o.client}, ${o.pay}eb`).join('; ')}` : ''}`
  if (detail === 'short') return head
  const stats = Object.entries(pc.stats).map(([k, v]) => `${k} ${v}`).join(', ')
  const skills = pc.skills.map(x => `${x.name} ${x.level}`).join(', ')
  const injuries = (pc.injuries ?? []).length ? `\nINJURIES: ${pc.injuries!.map(i => `${i.name} [id ${i.id}${i.treated ? ', treated' : ''}]`).join(', ')}` : ''
  return `${head}\nStats: ${stats}\nSkills: ${skills}${injuries}`
}

export function bagSection(s: GameState): string {
  const bag = s.pc.inventory ?? []
  return `GEAR: weapons ${s.pc.weapons.map(w => `${w.name} (${w.damage})`).join(', ') || 'none'} | bag ${bag.map(i => `${i.name}${i.qty > 1 ? ` ×${i.qty}` : ''} [id ${i.id}]`).join(', ') || 'empty'}`
}

export function sceneSection(s: GameState): string {
  const sc = s.scene
  if (!sc) return 'No scene is open (between scenes).'
  const here = loc(s, s.locationId)
  return [
    `CURRENT SCENE #${sc.no}: ${sc.title} — intent: ${sc.intent || '?'}; complication: ${sc.complication}${sc.altered ? `; altered: ${sc.altered}` : ''}`,
    here ? `PLACE: ${here.name}${here.district ? `, ${here.district}` : ''}${here.safe ? ' (SAFEHOUSE: the character is safe here; a good place to rest, plan and stash gear)' : ''}${here.vendor ? ` (${here.vendor === 'ripperdoc' ? 'a ripperdoc works here' : here.vendor === 'both' ? 'gear for sale and a ripperdoc' : 'gear for sale here'})` : ''} [id ${here.id}] — ${clip(here.description, 200)}${here.notes.length ? `\nEarlier here: ${here.notes.slice(-3).join('; ')}` : ''}` : '',
    `In-game date ${s.date} | tension ${s.chaos}/9`,
  ].filter(Boolean).join('\n')
}

export function peopleSection(s: GameState, opts: { secrets: boolean, cards: boolean }): string {
  const { present, regulars } = scenePresence(s)
  const card = (n: Npc) => {
    const bits = [n.role, n.factionId && fac(s, n.factionId)?.name, n.attitude && `attitude ${n.attitude}`, n.status && n.status !== 'active' && n.status,
      n.maxHp !== undefined && `${n.hp}/${n.maxHp} HP`].filter(Boolean).join(', ')
    if (!opts.cards) return `- ${n.name} [id ${n.id}]${bits ? ` (${bits})` : ''}`
    return `- ${n.name} [id ${n.id}]${bits ? ` (${bits})` : ''}${n.description ? `: ${clip(n.description, 140)}` : ''}${n.notes.length ? ` | ${n.notes.slice(-3).join('; ')}` : ''}${opts.secrets && n.secret ? ` | SECRET: ${n.secret}` : ''}`
  }
  const out: string[] = []
  if (present.length) out.push(`IN THE SCENE:\n${present.map(card).join('\n')}`)
  if (regulars.length) out.push(`USUALLY AROUND HERE (may or may not be present): ${regulars.map(n => `${n.name}${n.role ? ` (${n.role})` : ''}${n.known ? '' : ', not met'}`).join('; ')}`)
  return out.join('\n')
}

export function threadsSection(s: GameState, opts: { secrets: boolean }): { here: string, elsewhere: string } {
  const { present } = scenePresence(s)
  const ids = new Set(present.map(n => n.id))
  const { here, elsewhere } = relevantThreads(s, ids, opts)
  const name = (id?: string) => s.npcs.find(n => n.id === id)?.name
  const line = (t: Thread) => {
    const stage = t.stages?.length ? ` [stage ${Math.min(t.progress, t.stages.length - 1) + 1}/${t.stages.length}: ${t.stages[Math.min(t.progress, t.stages.length - 1)]}]` : ''
    const who = [...new Set([t.giverId, ...(t.npcIds ?? [])])].map(name).filter(Boolean).join(', ')
    const steps = t.steps?.length ? ` | ${stepBrief(t)}` : ''
    return `- ${t.kind === 'main' ? 'MAIN ' : ''}"${t.title}" [id ${t.id}]${t.steps?.length ? '' : stage} goal: ${t.goal ?? '?'}${steps}${t.deadline ? ` | DUE ${t.deadline}` : ''}${who ? ` | people: ${who}` : ''}${opts.secrets && t.plotLink ? ` | ties to plot: ${t.plotLink}` : ''}${t.notes.length ? ` | latest: ${t.notes.at(-1)}` : ''}`
  }
  return {
    here: here.length ? `THREADS IN PLAY HERE:\n${here.map(line).join('\n')}` : '',
    elsewhere: elsewhere.length ? `OTHER OPEN THREADS: ${elsewhere.map(t => `"${t.title}"`).join(', ')}` : '',
  }
}

export function worldSection(s: GameState, opts: { secrets: boolean }): string {
  if (!s.world) return ''
  const bb = s.world.bigBad.kind === 'npc' ? s.npcs.find(n => n.id === s.world!.bigBad.id)?.name : fac(s, s.world.bigBad.id)?.name
  const factions = s.factions.filter(f => opts.secrets || f.known).map(f => `${f.name} (${f.kind}, ${f.attitude} to the player, wants ${clip(f.goal, 80)}${f.clock && f.clock.filled >= 4 ? `; CLOSE to making their move, ${f.clock.filled}/${f.clock.size}: show signs of it` : ''}${f.clock?.moves ? `; has made ${f.clock.moves} move(s) already` : ''})`).join('; ')
  return [
    `PREMISE: ${clip(s.world.premise, 500)}${s.world.tone ? ` (tone: ${s.world.tone})` : ''}`,
    opts.secrets && bb ? `BIG BAD (secret unless revealed): ${bb}` : '',
    factions ? `FACTIONS: ${factions}` : '',
  ].filter(Boolean).join('\n')
}

export function combatSection(s: GameState): string {
  if (s.combat) return combatSummary(s)
  const m = s.scene?.map
  return m ? mapSummary(m, id => (id === 'pc' ? s.pc.name : s.npcs.find(n => n.id === id)?.name ?? id)) : ''
}

/** The scene so far (rolling digest) + the last few narrations verbatim. */
export function storySoFarInScene(s: GameState, log: { turn: number, events: unknown[], narration: string[] }[], beforeTurn: number, keepRaw = 3) {
  const sc = s.scene
  const digest = sc?.digest ? `SCENE SO FAR: ${sc.digest}` : ''
  const from = Math.max(sc?.openedAtTurn ?? 0, sc?.digestThroughTurn ?? -1)
  const raw = log.filter(t => t.turn > from && t.turn <= beforeTurn && t.narration.length).slice(-keepRaw)
  const recent = raw.length ? `LAST NARRATION${raw.length > 1 ? 'S' : ''} (continue from here, never repeat):\n${raw.map((t, i) => clip(t.narration.at(-1)!, i === raw.length - 1 ? 900 : 500)).join('\n---\n')}` : ''
  return { digest, recent }
}

/** Event lines for a set of turns. */
export function eventLines(s: GameState, turns: { events: unknown[] }[]) {
  return turns.flatMap(t => (t.events as Parameters<typeof describeEvent>[0][]).filter(e => e.type !== 'TurnStarted' && e.type !== 'SceneDigested').map(e => `- ${describeEvent(e, s)}`)).join('\n')
}
