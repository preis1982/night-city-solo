import { z } from 'zod'
import { ActionSchema, type Action } from '~~/engine/dispatch'
import { describeEvent } from '~~/engine/describe'
import { deniedPresence } from '~~/engine/world'
import { hasBuyIntent } from '~~/engine/intents'
import { assemble, scenePresence, type ContextReport } from './context'
import { ATTITUDES, type GameEvent, type GameState } from '~~/engine/types'

// After each narrated turn, a small JSON call records what changed in the world.
// Conservative by design: only facts that clearly happened in the latest turn.

const str = (extra: object = {}) => ({ type: 'string', ...extra })
const arr = (items: object, max: number) => ({ type: 'array', items, maxItems: max })
const orNone = (ids: string[]) => (ids.length ? [...ids, 'none'] : ['none'])

function schema(s: GameState) {
  const locIds = s.locations.map(l => l.id)
  const npcIds = s.npcs.filter(n => n.status !== 'dead').map(n => n.id)
  const threadIds = s.threads.filter(t => t.status === 'open').map(t => t.id)
  return {
    type: 'object',
    properties: {
      moved_to: str({ enum: orNone(locIds), description: 'a known place the character went to this turn, else none' }),
      new_place: {
        type: 'object',
        properties: { name: str(), district: str(), description: str() },
        required: ['name', 'district', 'description'],
        description: 'only if the character arrived somewhere NOT in the list; otherwise leave name empty',
      },
      met: arr(str({ enum: orNone(npcIds) }), 4),
      new_people: arr({
        type: 'object',
        properties: { name: str(), role: str(), description: str(), attitude: str({ enum: ATTITUDES }) },
        required: ['name', 'role', 'description', 'attitude'],
      }, 2),
      people_changes: arr({
        type: 'object',
        properties: { id: str({ enum: orNone(npcIds) }), attitude: str({ enum: [...ATTITUDES, 'same'] }), note: str() },
        required: ['id', 'attitude', 'note'],
      }, 4),
      threads: arr({
        type: 'object',
        properties: { id: str({ enum: orNone(threadIds) }), change: str({ enum: ['advanced', 'resolved', 'failed', 'learned_about'] }), note: str() },
        required: ['id', 'change', 'note'],
      }, 3),
      new_lead: {
        type: 'object',
        properties: { title: str(), summary: str(), goal: str(), giver: str({ enum: orNone(npcIds) }) },
        required: ['title', 'summary', 'goal', 'giver'],
        description: 'only if someone offered a NEW job or the character discovered a NEW lead; otherwise leave title empty',
      },
      money: arr({
        type: 'object',
        properties: { direction: str({ enum: ['received', 'paid'] }), amount: { type: 'integer', minimum: 1, maximum: 50000 }, reason: str() },
        required: ['direction', 'amount', 'reason'],
      }, 2),
      items_gained: arr({ type: 'object', properties: { name: str(), qty: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['name', 'qty'] }, 3),
      place_note: str({ description: 'one short fact worth remembering about the current place, or empty' }),
    },
    required: ['moved_to', 'met', 'new_people', 'people_changes', 'threads', 'place_note'],
  }
}

const Out = z.object({
  moved_to: z.string().default('none'),
  new_place: z.object({ name: z.string().default(''), district: z.string().default(''), description: z.string().default('') }).optional(),
  met: z.array(z.string()).default([]),
  new_people: z.array(z.object({ name: z.string(), role: z.string().default(''), description: z.string().default(''), attitude: z.string().default('neutral') })).default([]),
  people_changes: z.array(z.object({ id: z.string(), attitude: z.string().default('same'), note: z.string().default('') })).default([]),
  threads: z.array(z.object({ id: z.string(), change: z.string(), note: z.string().default('') })).default([]),
  new_lead: z.object({ title: z.string().default(''), summary: z.string().default(''), goal: z.string().default(''), giver: z.string().default('none') }).optional(),
  place_note: z.string().default(''),
  money: z.array(z.object({ direction: z.enum(['received', 'paid']), amount: z.number().int(), reason: z.string().default('') })).default([]),
  items_gained: z.array(z.object({ name: z.string(), qty: z.number().int().default(1) })).default([]),
})

/** Only the people who could plausibly matter this turn: in the scene, regulars here, named in the narration, unmet key people. */
function roster(s: GameState, narration: string) {
  const loc = (id?: string) => s.locations.find(l => l.id === id)?.name
  const text = narration.toLowerCase()
  const { present, regulars } = scenePresence(s)
  const close = new Set([...present, ...regulars].map(n => n.id))
  const people = s.npcs.filter(n => n.status !== 'dead' && (
    close.has(n.id)
    || text.includes(n.name.toLowerCase().split(/\s+/).find(w => w.length > 2) ?? '\u0000')
    || (!n.known && n.plotRole && n.plotRole !== 'minor')
  ))
  const here = s.locations.find(l => l.id === s.locationId)
  return [
    `PLACES: ${s.locations.map(l => `${l.id}=${l.name}`).join('; ') || 'none'}`,
    `CURRENT PLACE: ${here?.name ?? 'unknown'}${here?.notes.length ? ` (already noted: ${here.notes.slice(-4).join(' | ')})` : ''}`,
    `PEOPLE: ${people.map(n => `${n.id}=${n.name}${n.role ? ` (${n.role})` : ''}${n.known ? '' : ' [not met]'}${n.locationId ? ` @${loc(n.locationId)}` : ''}${n.hostile ? ' [combatant]' : ''}${n.status === 'down' ? ' [DOWN: alive, incapacitated]' : n.status === 'fled' ? ' [fled]' : ''}`).join('; ') || 'none'}`,
    `OPEN THREADS:\n${s.threads.filter(t => t.status === 'open').map(t => {
      const stage = t.stages?.length ? ` | CURRENT STAGE: ${t.stages[Math.min(t.progress, t.stages.length - 1)]}` : ''
      return `- ${t.id}="${t.title}"${t.known === false ? ' [player unaware]' : ''} goal: ${t.goal ?? '?'}${stage}`
    }).join('\n') || 'none'}`,
  ].join('\n')
}

export async function bookkeep(state: GameState, events: GameEvent[], narration: string, content = useContent()): Promise<{ actions: Action[], dropped: string[], context?: ContextReport }> {
  const happened = events.map(e => `- ${describeEvent(e, state)}`).join('\n')
  const binding = bindingOutcomes(events, state)
  const denied = deniedPresence(events, state.npcs)
  const SYSTEM = `You are the continuity keeper for a solo cyberpunk tabletop game. You read ONE turn and record only what clearly happened in it, according to the NARRATION (what the player intended but did not happen does not count). Output JSON.
- moved_to: a listed place the character physically went to this turn. Leave "none" if they stayed put.
- new_place: fill in only if they arrived somewhere that is not listed.
- met: listed people the character actually spoke to or clearly encountered this turn.
- People marked [DOWN] are unconscious or incapacitated, NOT dead. Never write that they were killed or died; only the engine decides death.
- new_people: named or clearly distinct people who appeared for the first time and are not listed (never enemies already marked [combatant], never crowds).
- people_changes: a listed person's attitude toward the character clearly changed, or something important about them was learned. attitude "same" if unchanged.
- threads: "advanced" ONLY if a concrete step toward the goal (or the CURRENT STAGE) was completed: someone found, an item obtained, a deal struck, a place reached for the job. Noticing atmosphere or being attacked is not progress, "resolved" if it was completed, "failed" if it can no longer be completed, "learned_about" if the character first heard about a thread marked [player unaware].
- new_lead: only for a genuinely NEW job or mystery not already in the threads.
- money: eddies that actually changed hands in the NARRATION this turn (a fixer pays, the character pays a bribe or a fee). Use the exact amount stated. Promised-but-not-paid money does not count. Purchases from the shop are already recorded; don't repeat them.
- items_gained: physical things the character clearly took or was handed this turn (a keycard, a gun, a data chip). Not things merely seen.
- place_note: one short NEW fact about the current place worth remembering on a return visit (who hangs out here, what changed). Empty if it repeats something already noted.
- BINDING OUTCOMES are true even if the narration is vague or contradicts them. If an oracle said someone is NOT present, do not mark them met or present.
- Only credit thread progress for what the player character chose to do (the line starting with ▶) and its dice results, never for things the narration had them do on their own.
When in doubt, leave it out. Empty lists are normal.`
  const built = assemble('bookkeeper', SYSTEM, [
    { key: 'roster', priority: 9, required: true, text: roster(state, narration) },
    { key: 'turn', priority: 10, required: true, text: `THIS TURN:\n${happened}` },
    { key: 'binding', priority: 10, required: true, text: binding.length ? `BINDING OUTCOMES:\n${binding.map(b => `- ${b}`).join('\n')}` : '' },
    { key: 'narration', priority: 10, required: true, text: `NARRATION:\n${narration}` },
  ])
  const out = await ollamaChat(built.messages, { format: schema(state), temperature: 0.2 })

  let o: z.infer<typeof Out>
  const context = { ...built.report, promptTokens: out.promptTokens, ms: out.ms }
  try { o = Out.parse(JSON.parse(out.text)) }
  catch { return { actions: [], dropped: ['bookkeeper returned invalid JSON'], context } }

  const raw: unknown[] = []
  const dropped: string[] = []
  const npc = (id: string) => state.npcs.find(n => n.id === id)
  if (o.moved_to !== 'none' && o.moved_to !== state.locationId) raw.push({ type: 'location.enter', id: o.moved_to })
  else if (o.new_place?.name.trim() && !state.locations.some(l => l.name.toLowerCase() === o.new_place!.name.trim().toLowerCase())) {
    raw.push({ type: 'location.add', name: o.new_place.name.trim(), district: o.new_place.district, description: o.new_place.description, enter: true })
  }
  // hard guard: the oracle said they're not here, so the narration can't make them present
  for (const id of denied) dropped.push(`${npc(id)?.name ?? id}: the oracle said not present`)
  for (const id of new Set(o.met)) if (id !== 'none' && !denied.has(id) && npc(id) && !npc(id)!.known) raw.push({ type: 'npc.update', id, known: true })
  for (const p of o.new_people) {
    if (!p.name.trim() || state.npcs.some(n => n.name.toLowerCase() === p.name.trim().toLowerCase())) continue
    raw.push({ type: 'npc.add', name: p.name.trim(), role: p.role || undefined, description: p.description || undefined, attitude: p.attitude, locationId: state.locationId })
  }
  // hard guard: only the engine kills people; notes claiming death for someone who is merely down are dropped
  const DEATH = /\b(killed|dead|died|dies|slain|murdered|executed|corpse|body (was|is) (cold|lifeless))\b/i
  for (const c of o.people_changes) {
    if (c.id === 'none' || !npc(c.id) || denied.has(c.id)) continue
    if (npc(c.id)!.status !== 'dead' && DEATH.test(c.note)) { dropped.push(`${npc(c.id)!.name}: note claims death but they're ${npc(c.id)!.status ?? 'alive'}`); c.note = '' }
    const attitude = c.attitude !== 'same' && c.attitude !== npc(c.id)!.attitude ? c.attitude : undefined
    if (attitude || c.note.trim()) raw.push({ type: 'npc.update', id: c.id, attitude, note: c.note.trim() || undefined, known: true })
  }
  // A thread can only move if it plausibly involves this turn: we're at one of its places,
  // or one of its people shows up in the narration. Stops "hacked a drone" advancing an unrelated job.
  const text = `${narration}\n${happened}`.toLowerCase()
  const relevant = (threadId: string) => {
    const th = state.threads.find(x => x.id === threadId)
    if (!th) return false
    if (th.locationIds?.includes(state.locationId ?? '')) return true
    const people = [th.giverId, ...(th.npcIds ?? [])].map(i => state.npcs.find(n => n.id === i)?.name).filter((x): x is string => !!x)
    return people.some(p => text.includes(p.toLowerCase().split(' ')[0]!))
  }
  for (const t of o.threads) {
    if (t.id === 'none') continue
    if (t.change !== 'learned_about' && !relevant(t.id)) { dropped.push(`thread ${t.id} ${t.change}: not involved in this turn`); continue }
    // the main plot can't be abandoned by the bookkeeper, and only resolves from its final stage
    const th = state.threads.find(x => x.id === t.id)
    if (th?.kind === 'main' && t.change === 'failed') { dropped.push('main plot: only the player can abandon it'); continue }
    // threads with steps only dead-end through the dice (failed paths) or deadlines, never on the narrator's say-so
    if (th?.steps?.length && t.change === 'failed') { dropped.push(`${th.title}: dead ends come from failed steps, not narration`); continue }
    if (th?.kind === 'main' && t.change === 'resolved' && th.stages?.length && th.progress < th.stages.length - 1) { dropped.push('main plot: not at its final stage yet'); continue }
    const note = t.note.trim() || undefined
    // a thread with steps only moves through its ways (or plan B); the story can complete a step only
    // when the player actually pulled something off this turn (a successful check)
    if (th?.steps?.length && t.change === 'advanced' && !events.some(e => e.type === 'CheckRolled' && e.success)) {
      dropped.push(`${th.title}: steps advance through their ways, not narration alone`)
      continue
    }
    if (t.change === 'advanced') raw.push({ type: 'thread.update', id: t.id, progressDelta: 1, note, known: true })
    if (t.change === 'resolved') raw.push({ type: 'thread.update', id: t.id, status: 'resolved', progressDelta: 0, note, known: true })
    if (t.change === 'failed') raw.push({ type: 'thread.update', id: t.id, status: 'abandoned', progressDelta: 0, note })
    if (t.change === 'learned_about') raw.push({ type: 'thread.update', id: t.id, progressDelta: 0, note, known: true })
  }
  if (o.new_lead?.title.trim() && !state.threads.some(t => t.title.toLowerCase() === o.new_lead!.title.trim().toLowerCase())) {
    raw.push({
      type: 'thread.add', title: o.new_lead.title.trim(), kind: 'side', summary: o.new_lead.summary, goal: o.new_lead.goal,
      giverId: o.new_lead.giver !== 'none' ? o.new_lead.giver : undefined, locationIds: state.locationId ? [state.locationId] : undefined,
    })
  }
  // money: the amount must literally appear in this turn's narration (e.g. "3,500 eddies"), and paying needs the cash
  const numbersInText = new Set((narration.match(/\d[\d,.]*/g) ?? []).map(n => Number(n.replace(/[,.]/g, ''))))
  const alreadyRecorded = events.filter(e => e.type === 'MoneyChanged').map(e => Math.abs((e as { amount: number }).amount))
  let cash = state.pc.eddies ?? 0
  for (const m of o.money) {
    if (!numbersInText.has(m.amount)) { dropped.push(`money ${m.amount}: amount not in the narration`); continue }
    if (alreadyRecorded.includes(m.amount)) continue
    if (m.direction === 'paid' && m.amount > cash) { dropped.push(`money: can't pay ${m.amount} with ${cash}`); continue }
    cash += m.direction === 'received' ? m.amount : -m.amount
    raw.push({ type: 'money.change', amount: m.direction === 'received' ? m.amount : -m.amount, reason: m.reason.trim() || (m.direction === 'received' ? 'payment' : 'paid') })
  }
  // items: must be named in the narration; matched to the catalog when possible.
  // Never on a turn where the player tried to BUY: purchases only go through the shop (no free stims).
  const lower = narration.toLowerCase()
  const playerText = events.filter(e => e.type === 'PlayerActed').map(e => (e as { text: string }).text).join(' ')
  const buying = hasBuyIntent(playerText)
  if (buying && o.items_gained.length) dropped.push(`items ${o.items_gained.map(i => i.name).join(', ')}: purchases go through the shop`)
  // a loot table was rolled this turn: the table already decided what was found (and added it)
  const looted = events.some(e => e.type === 'TableRolled' && content.table((e as { tableId: string }).tableId)?.category === 'loot')
  if (looted && o.items_gained.length) dropped.push(`items ${o.items_gained.map(i => i.name).join(', ')}: the loot table decided what was found`)
  for (const it of buying || looted ? [] : o.items_gained) {
    const name = it.name.trim()
    const words = name.toLowerCase().split(/\W+/).filter(w => w.length > 3)
    if (!name || !words.some(w => lower.includes(w))) { dropped.push(`item ${name}: not in the narration`); continue }
    if (events.some(e => e.type === 'ItemGained' && (e as { name: string }).name.toLowerCase() === name.toLowerCase())) continue
    const known = [...content.items.values()].map(x => x.item).find(x => x.name.toLowerCase() === name.toLowerCase() || words.every(w => x.name.toLowerCase().includes(w)))
    raw.push({ type: 'item.gain', itemId: known?.id, name: known?.name ?? name.slice(0, 80), qty: Math.min(Math.max(it.qty, 1), 20), reason: 'picked up' })
  }
  if (o.place_note.trim() && state.locationId) raw.push({ type: 'location.note', id: state.locationId, note: o.place_note.trim().slice(0, 300) })

  const actions: Action[] = []
  for (const r of raw) {
    const a = ActionSchema.safeParse(r)
    if (a.success) actions.push(a.data)
    else dropped.push(`${(r as { type: string }).type}: ${a.error.issues[0]?.message}`)
  }
  return { actions, dropped, context }
}
