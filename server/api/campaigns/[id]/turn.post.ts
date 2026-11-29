import { z } from 'zod'

import { ActionSchema, type Action } from '~~/engine/dispatch'
import { inventoryIntents, pathIntent, situationTables, stealthIntents, tableIntents, workIntent } from '~~/engine/intents'

const Body = z.object({
  text: z.string().min(1).max(2000),
  narrate: z.boolean().default(true),
  /** exact actions chosen from a menu (e.g. clicking a token): skips the GM planner, still narrated + bookkept */
  actions: z.array(ActionSchema).max(4).optional(),
})

/**
 * One player turn, GM-driven:
 *   1. log what the player does
 *   2. GM planner (LLM, JSON-constrained) picks checks/oracle/tables/spawns
 *   3. engine validates + rolls each one
 *   4. narrator describes the results
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const { text, narrate, actions: chosen } = await readValidatedBody(event, Body.parse)
  const content = useContent()

  startSession(id) // no-op if one is already open
  const before = getCampaign(id).state
  const startTurn = before.turn
  startProgress(id, startTurn)
  try { return await runTurn(id, text, narrate, chosen, content, startTurn) }
  catch (e: any) { finishProgress(id, e?.statusMessage ?? e?.message ?? 'error'); throw e }
  finally { finishProgress(id) }
})

async function runTurn(id: string, text: string, narrate: boolean, chosen: Action[] | undefined, content: ReturnType<typeof useContent>, startTurn: number) {
  const memory = memoryContext(id)
  let state = applyAction(id, { type: 'player.act', text }).state

  setProgress(id, 'reading', chosen?.length ? 'getting your move ready' : 'the GM is reading what you did and deciding what to roll')
  const plan = chosen?.length
    ? { assessment: 'chosen from the menu', actions: chosen, dropped: [] as string[], ms: 0, context: undefined }
    : await planTurn(state, content, getLog(id, Math.max(0, state.turn - 8)), text, memory)
  if (plan.context) recordContext(id, plan.context, { promptTokens: plan.context.promptTokens, ms: plan.context.ms })
  // tactical stealth verbs are detected in code: one clear action per turn, overriding the planner
  if (!chosen?.length) {
    const sneak = stealthIntents(text, state)
    if (sneak.length) {
      plan.actions = sneak
      plan.assessment = ({ 'stealth.wait': 'wait', 'stealth.distract': 'distract', 'stealth.advance': 'creep forward', 'stealth.takedown': 'takedown' } as Record<string, string>)[sneak[0]!.type] ?? plan.assessment
    }
  }
  // buying from the catalog / using an item from the bag is detected in code (the 9B planner keeps missing it)
  if (!chosen?.length && !state.stealth?.tactical) {
    const intents = inventoryIntents(text, state, content)
    for (const i of intents) {
      if (i.type === 'item.use') plan.actions = plan.actions.filter(a => !['heal.patch', 'item.use'].includes(a.type))
      if (i.type === 'item.buy') plan.actions = plan.actions.filter(a => a.type !== 'item.buy')
      plan.actions.unshift(i)
    }
    if (intents.length) {
      const rest = plan.actions.slice(intents.length).map(a => ('reason' in a && a.reason) || a.type)
      plan.assessment = [...intents.map(i => (i.type === 'item.buy' ? 'buy' : 'use item')), ...rest].join('; ')
    }
  }
  // the player clearly describes one of a thread's listed ways → that way (it rolls its own check)
  if (!chosen?.length && !state.combat && state.stealth?.status !== 'active' && state.netrun?.status !== 'active' && !plan.actions.some(a => a.type === 'thread.attempt' || a.type === 'thread.improvise')) {
    const way = pathIntent(text, state)
    if (way) {
      plan.actions = [way, ...plan.actions.filter(a => a.type !== 'check')]
      plan.assessment = 'work the thread'
    }
  }
  // "any work?" → the gig board (the planner tends to roll the old gig table instead)
  if (!chosen?.length) {
    const work = workIntent(text, state)
    if (work.length) {
      plan.actions = [...work, ...plan.actions.filter(a => !(a.type === 'table.roll' && /gig/.test(a.tableId)) && a.type !== 'gig.board')]
      plan.assessment = 'check the gig board'
    }
  }
  // tables the GM picked are marked as the GM's; clear cues in the player's words add their table (max 2 tables a turn)
  for (const a of plan.actions) if (a.type === 'table.roll') a.by ??= 'gm'
  if (!chosen?.length) {
    const cue = tableIntents(text, state, content).filter(c => c.type === 'table.roll' && !plan.actions.some(a => a.type === 'table.roll' && a.tableId === c.tableId))
    if (cue.length && plan.actions.filter(a => a.type === 'table.roll').length < 2) {
      plan.actions.push(...cue)
      plan.assessment = [plan.assessment !== 'No roll needed.' ? plan.assessment : '', 'roll a table'].filter(Boolean).join('; ')
    }
  }
  const failed: string[] = [...plan.dropped]
  // "I want to sneak in and…": the GM plans the infiltration (LLM) before anything else happens
  if ('infiltrate' in plan && plan.infiltrate && !state.combat && state.stealth?.status !== 'active') {
    setProgress(id, 'planning', 'the GM is planning the infiltration')
    try { state = (await startInfiltration(id, plan.infiltrate)).state }
    catch (e: any) { failed.push(`infiltration: ${e?.statusMessage ?? e.message}`) }
  }
  // a fight is about to happen in a scene without a map: sketch one first so positions are real (non-fatal)
  const FIGHTY = new Set(['combat.start', 'combat.attack', 'npc.spawn'])
  if (state.scene && !state.scene.map && plan.actions.some(a => FIGHTY.has(a.type))) {
    setProgress(id, 'map', 'the GM is sketching the map')
    try { state = (await drawSceneMap(id)).state }
    catch (e: any) { failed.push(`map: ${e?.statusMessage ?? e.message}`) }
  }
  const TURN_ACTIONS = new Set(['combat.attack', 'combat.move', 'combat.cover', 'combat.autofire', 'combat.suppress', 'combat.throw'])
  /** these already advance the fight themselves when used mid-combat */
  const SELF_ADVANCING = new Set(['combat.reload', 'heal.patch', 'heal.stabilize', 'heal.treat', 'heal.npc', 'item.use'])
  let usedCombatTurn = false
  for (const action of plan.actions) {
    setProgress(id, 'rolling', describeAction(action, content))
    try {
      // opening fire outside a fight starts one first
      if (TURN_ACTIONS.has(action.type) && !state.combat) {
        state = applyAction(id, { type: 'combat.start', reason: 'violence breaks out' }).state
        if (!state.combat) continue // the fight ended before the player could act (e.g. everyone fled)
      }
      const wasInCombat = !!state.combat
      state = applyAction(id, action).state
      if (TURN_ACTIONS.has(action.type) || SELF_ADVANCING.has(action.type) || (action.type === 'combat.start' && wasInCombat === false)) usedCombatTurn = true
    }
    catch (e: any) { failed.push(`${action.type}: ${e?.statusMessage ?? e.message}`) }
  }
  // a first visit somewhere rolls the place's arrival table, so the narrator has real details to work with
  const arrived = getLog(id, startTurn + 1).flatMap(t => t.events).find(e => e.type === 'LocationEntered' && e.firstVisit) as { name: string } | undefined
  if (arrived && !state.combat && !plan.actions.some(a => a.type === 'table.roll')) {
    for (const a of situationTables(content, 'arrive', `first time at ${arrived.name}: what's going on here`)) {
      setProgress(id, 'rolling', describeAction(a, content))
      try { state = applyAction(id, a).state }
      catch (e: any) { failed.push(`table: ${e?.statusMessage ?? e.message}`) }
    }
  }
  // In a fight, anything else the player did (a check, talking) still costs their turn: enemies act.
  if (state.combat && !usedCombatTurn) {
    try { state = applyAction(id, { type: 'combat.advance' }).state }
    catch (e: any) { failed.push(`combat.advance: ${e?.statusMessage ?? e.message}`) }
  }

  let narration: { text: string, ms?: number } | null = null
  if (narrate) {
    const log = getLog(id, Math.max(0, state.turn - 14))
    setProgress(id, 'narrating', 'the narrator is writing the scene')
    const built = buildNarratorContext(state, log, undefined, startTurn, memory)
    const out = await ollamaChat(built.messages, { temperature: 0.7, maxTokens: built.detail ? 700 : 260 })
    recordContext(id, built.report, out)
    saveNarration(id, state.turn, cleanNarration(out.text), out.model)
    narration = { text: cleanNarration(out.text), ms: out.ms }

    // continuity: record who was met, where we went, thread progress… (never fatal)
    if (state.world || state.locations.length) {
      setProgress(id, 'recording', 'recording what changed (people, places, threads)')
      try {
        const turnEvents = getLog(id, startTurn + 1).flatMap(t => t.events)
        const kept = await bookkeep(state, turnEvents, cleanNarration(out.text))
        if (kept.context) recordContext(id, kept.context, { promptTokens: kept.context.promptTokens, ms: kept.context.ms })
        failed.push(...kept.dropped.map(d => `bookkeeper: ${d}`))
        for (const action of kept.actions) {
          try { state = applyAction(id, action).state }
          catch (e: any) { failed.push(`bookkeeper ${action.type}: ${e?.statusMessage ?? e.message}`) }
        }
      }
      catch (e: any) { failed.push(`bookkeeper: ${e?.statusMessage ?? e.message}`) }
    }
  }

  // fold older narration of this scene into the rolling summary, after the player already has their turn
  void updateSceneDigest(id)
  // new leads from this turn get their steps
  if (state.threads.some(t => t.status === 'open' && !t.steps?.length && !t.planFailed)) void planOpenThreads(id)

  return {
    state,
    entries: getLog(id, startTurn + 1),
    gm: { assessment: plan.assessment, rolled: plan.actions.length, failed, planMs: plan.ms },
    narration,
  }
}
