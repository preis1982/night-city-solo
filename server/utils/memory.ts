import { and, asc, desc, eq, gt, isNull } from 'drizzle-orm'
import { describeEvent } from '~~/engine/describe'
import type { GameEvent, GameState } from '~~/engine/types'
import { IP } from '~~/engine/roles'

// Long-term memory: scene summaries (in GameState), session recaps and the campaign "story so far" (in the DB).
// Summaries are factual notes for the GM, not prose for the reader.

// ---------- sessions ----------

export function listSessions(id: string) {
  return useDb().select().from(schema.sessions).where(eq(schema.sessions.campaignId, id)).orderBy(asc(schema.sessions.no)).all()
}

export function openSession(id: string) {
  return useDb().select().from(schema.sessions)
    .where(and(eq(schema.sessions.campaignId, id), isNull(schema.sessions.endedTurn)))
    .orderBy(desc(schema.sessions.no)).get()
}

export function startSession(id: string, title = '') {
  const existing = openSession(id)
  if (existing) return existing
  const db = useDb()
  const { state } = getCampaign(id)
  const last = db.select().from(schema.sessions).where(eq(schema.sessions.campaignId, id)).orderBy(desc(schema.sessions.no)).get()
  const row = { campaignId: id, no: (last?.no ?? 0) + 1, title, startedTurn: state.turn, startedAt: new Date() }
  db.insert(schema.sessions).values(row).run()
  // a new session refills Luck
  try { applyAction(id, { type: 'luck.refill' }) }
  catch { /* never block starting a session */ }
  return openSession(id)!
}

/** Close the open session: write its recap and fold it into the story so far. */
export async function endSession(id: string) {
  const session = openSession(id)
  if (!session) throw createError({ statusCode: 400, statusMessage: 'No session in progress' })
  const { state, story } = getCampaign(id)
  const db = useDb()
  // playing a session is worth improvement points
  if (state.turn > session.startedTurn) applyAction(id, { type: 'ip.award', amount: IP.session, reason: `session ${session.no}` })
  db.update(schema.sessions).set({ endedTurn: getCampaign(id).state.turn, endedAt: new Date() }).where(eq(schema.sessions.id, session.id)).run()
  if (state.turn === session.startedTurn) return { session: { ...session, endedTurn: state.turn }, recap: '', story }

  const recap = await writeSessionRecap(id, session.startedTurn, state.turn, state)
  const title = session.title || await writeTitle(recap)
  db.update(schema.sessions).set({ recap, title }).where(eq(schema.sessions.id, session.id)).run()
  const newStory = await rewriteStory(story, recap, state)
  db.update(schema.campaigns).set({ story: newStory }).where(eq(schema.campaigns.id, id)).run()
  return { session: { ...session, endedTurn: state.turn, recap, title }, recap, story: newStory }
}

/** Keep sessions consistent after an undo back to `turn`. */
export function rewindSessions(id: string, turn: number) {
  const db = useDb()
  db.delete(schema.sessions).where(and(eq(schema.sessions.campaignId, id), gt(schema.sessions.startedTurn, turn))).run()
  db.update(schema.sessions).set({ endedTurn: null, endedAt: null })
    .where(and(eq(schema.sessions.campaignId, id), gt(schema.sessions.endedTurn, turn))).run()
}

export function updateSession(id: string, no: number, patch: { title?: string, recap?: string }) {
  useDb().update(schema.sessions).set(patch).where(and(eq(schema.sessions.campaignId, id), eq(schema.sessions.no, no))).run()
}

export function setStory(id: string, story: string) {
  useDb().update(schema.campaigns).set({ story }).where(eq(schema.campaigns.id, id)).run()
}

// ---------- transcripts ----------

/** Compact text transcript of turns in (fromTurn, toTurn], for summarizing. */
export function transcript(id: string, fromTurn: number, toTurn: number, state: GameState, maxChars = 14_000) {
  const lines: string[] = []
  for (const t of getLog(id, fromTurn + 1)) {
    if (t.turn > toTurn) break
    for (const e of t.events) {
      const line = storyLine(e, state)
      if (line) lines.push(line)
    }
    const n = t.narration.at(-1)
    if (n) lines.push(`  ${n.replace(/\s+/g, ' ').slice(0, 500)}`)
  }
  let text = lines.join('\n')
  // keep the most recent part if it's too long
  if (text.length > maxChars) text = `…\n${text.slice(-maxChars)}`
  return text
}

/** One in-fiction line per event; bookkeeping (chaos, decks, settings, sheet edits) is left out entirely. */
const SKIP = new Set(['TurnStarted', 'DeckShuffled', 'SceneSummarized', 'SceneClosed', 'ChaosChanged', 'SettingsChanged', 'PcUpdated', 'JokerDrawn', 'CampaignStarted', 'DiceRolled'])
function storyLine(e: GameEvent, state: GameState): string | null {
  if (SKIP.has(e.type)) return null
  switch (e.type) {
    case 'PlayerActed': return `${state.pc.name}: "${e.text}"`
    case 'SceneOpened': return `[New scene: ${e.title}${e.intent ? ` — goal: ${e.intent}` : ''}]`
    case 'OracleAsked': return `(Established: ${e.question || 'it'} — ${e.result}${e.modifier ? ` ${e.modifier}` : ''})`
    case 'CheckRolled': return `(${e.reason || e.skill}: ${e.success ? 'succeeded' : 'failed'})`
    case 'AttackRolled': return `(${e.attackerName} attacks ${e.targetName}: ${e.hit ? 'hit' : 'miss'})`
    case 'DamageDealt': return e.hpLoss ? `(${e.targetName} is ${e.state === 'fine' ? 'hurt' : e.state}${e.crit ? `, ${e.crit.toLowerCase()}` : ''})` : null
    case 'TableRolled': return `(${e.text})`
    default: return `(${describeEvent(e, state)})`
  }
}

// ---------- summarizers ----------

const FACTS_STYLE = `Write plain factual notes for a game master, past tense, third person, no purple prose.
Keep every proper name (people, gangs, corps, places), what was gained or lost (money, items, injuries), who was hurt or killed, promises and debts, and unresolved threads.
Never mention dice, HP numbers, DV, chaos, "the oracle", "the narrator", "the engine" or any other game terms. Lines in parentheses are established facts; quoted lines are what the character said or did.
Use the same pronouns for each person throughout.`

async function summarize(system: string, user: string) {
  const out = await ollamaChat([{ role: 'system', content: system }, { role: 'user', content: user }], { temperature: 0.3 })
  return out.text.replace(/^["']|["']$/g, '').trim()
}

export async function writeSceneSummary(id: string, sceneNo: number) {
  const { state } = getCampaign(id)
  const scene = state.scene?.no === sceneNo ? state.scene : state.scenes.find(s => s.no === sceneNo)
  if (!scene) throw createError({ statusCode: 404, statusMessage: `No scene ${sceneNo}` })
  const text = transcript(id, scene.openedAtTurn, scene.closedAtTurn ?? state.turn, state)
  if (!text.trim()) return ''
  return summarize(
    `You summarize one scene of a solo cyberpunk tabletop game in 3–5 sentences. ${FACTS_STYLE}`,
    `Scene #${scene.no}: ${scene.title}\nThe character (${state.pc.name}) intended to: ${scene.intent || '(unstated)'}\n\nWhat happened:\n${text}\n\nSummary:`,
  )
}

async function writeSessionRecap(id: string, fromTurn: number, toTurn: number, state: GameState) {
  const scenes = [...state.scenes, ...(state.scene ? [state.scene] : [])]
    .filter(s => s.openedAtTurn >= fromTurn && s.openedAtTurn < toTurn)
  const sceneNotes = scenes.filter(s => s.summary).map(s => `- Scene ${s.no} "${s.title}": ${s.summary}`).join('\n')
  const text = transcript(id, fromTurn, toTurn, state, sceneNotes ? 6000 : 14_000)
  return summarize(
    `You write the recap of one play session of a solo cyberpunk tabletop game in 5–8 sentences, in order. ${FACTS_STYLE}
End with one sentence starting "Open threads:" listing everything unresolved: unfinished jobs and their deadlines or payouts, unpaid debts, enemies still out there, unanswered questions. A job that was accepted but not completed is always an open thread.`,
    `Character: ${state.pc.name} (${state.pc.role}), currently ${state.pc.hp}/${state.pc.maxHp} HP${(state.pc.injuries ?? []).length ? `, injuries: ${state.pc.injuries!.map(i => i.name).join(', ')}` : ''}.
Open threads tracked: ${state.threads.filter(t => t.status === 'open').map(t => t.title).join('; ') || 'none'}
${sceneNotes ? `Scene summaries:\n${sceneNotes}\n` : ''}
Session log:\n${text}\n\nRecap:`,
  )
}

async function rewriteStory(previous: string, recap: string, state: GameState) {
  return summarize(
    `You maintain the "story so far" of a solo cyberpunk tabletop campaign: one tight paragraph of at most 180 words that a game master reads before every session.
Merge the new session into the existing story. Keep what still matters (key people, factions, debts, enemies, the character's situation), drop resolved trivia. ${FACTS_STYLE}`,
    `Character: ${state.pc.name} (${state.pc.role}).
Story so far:\n${previous || '(the campaign has just begun)'}\n\nNew session recap:\n${recap}\n\nUpdated story so far:`,
  )
}

async function writeTitle(recap: string) {
  const t = await summarize('Give a short, punchy title (2–5 words) for this episode of a cyberpunk story. Output only the title, no quotes.', recap)
  return t.split('\n')[0]!.slice(0, 60)
}

/** What the GM and narrator should always remember. */
export function memoryContext(id: string) {
  const { story } = getCampaign(id)
  const sessions = listSessions(id)
  const lastDone = [...sessions].reverse().find(s => s.endedTurn !== null && s.recap)
  return {
    story,
    previously: lastDone ? `Session ${lastDone.no}${lastDone.title ? ` "${lastDone.title}"` : ''}: ${lastDone.recap}` : '',
  }
}
