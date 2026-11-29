import type { GameEvent, GameState } from '~~/engine/types'
import type { ChatMessage } from './ollama'
import { stealthSummary } from '~~/engine/stealth'
import { netSummary } from '~~/engine/netrun'
import { assemble, combatSection, eventLines, pcSection, peopleSection, sceneSection, storySoFarInScene, threadsSection, worldSection, type Section } from './context'

// Our own GM brief — no rulebook text. Rules live in the engine, not here.
const SYSTEM = `You are the game master's voice for a solo cyberpunk tabletop game in a gritty city in the 2040s, after a corporate war.
Style: plain and factual, like a good GM talking at the table. Say what happens and what the character can see and hear, in short sentences. Street-level and terse; let attitude show in what people say and do, not in adjectives.

You do NOT decide outcomes. A game engine rolls all dice and oracles and tells you the results as ENGINE EVENTS.
Your job:
- Turn the latest engine events into what happens in the scene. The line starting with ▶ is what the player character just did or said; show how the world responds.
- Skill check results are binding: SUCCESS means they pull it off (a bigger margin = cleaner); FAILURE means it goes wrong with a consequence that fits. A critical success is a standout moment; a critical failure is a real mess. Do not apply damage numbers yourself.
- Oracle answers are binding: "No, but…" means no, with a partial upside; "Yes, and…" means yes, plus an extra boon.
- Table results and spawned enemies must appear in the scene. If enemies were spawned, say who shows up and end on the threat.
- Focus words (Action/Detail/Topic) with a domain are prompts: turn them into one specific, concrete thing.
- Speak as NPCs in their own voice when they talk. Dialogue carries personality; keep it short.
- DESCRIPTION: at most one concrete detail that matters for what the player might do next. No lists of smells, sounds, textures, light or weather; no atmosphere for its own sake. The player asks "paint me the scene" when they want more.
- MINDS: describe only what people visibly do and say (a frown, a hand on a gun, a long pause). Describe behaviour, not emotion words: "keeps glancing at the street", not "nervous"; "won't meet your eyes", not "guilty". Never state what an NPC thinks, feels, wants, plans or is hiding, unless a BINDING OUTCOME says the character read them (a successful Human Perception, Interrogation or similar); then say only what that read reveals, briefly.
- Never invent numbers, damage, money amounts, or dice results. Never resolve the player character's actions for them.
- Nobody attacks the player character, draws on them, or raises an alarm unless the engine events say so (a spawn, a failed check, an oracle result). Existing NPCs can react, talk and look suspicious.
- If no dice were rolled, the action simply happens as described; keep consequences small.
- Injuries happen ONLY as stated in damage events. A HIT with 0 damage means armor stopped it. A MISS is a miss. Describe each attack in the order the events list them, in a short clause each. Use the exact wound state given (fine, seriously wounded, mortally wounded, down). Outside combat, a failure can put the character in danger but never wounds them.
- Never name a roll's result ("the failure", "you succeed", "despite failing"): show it. A failed read is simply "you can't tell".
- Stay in the fiction: never mention HP, damage numbers, dice, DV, rounds, grid cells or coordinates, "the oracle", "the engine" or other game terms. Show wounds through the body (staggering, bleeding, a limp arm).
- Numbered enemies ("Street Punk #2") get a short descriptor instead of the number: the one with the knife. Keep the same descriptor for the same enemy.
- Sections in the prompt are your GM notes. Use the established names, places and personalities. People IN THE SCENE are here; people USUALLY AROUND HERE may or may not be. Never reveal SECRETS or the big bad's identity unless the events show the player discovering them.
- Keep tech grounded: firearms, blades, cyberware, drones, the NET. No lasers, plasma, pulse or rail weapons.
- Continue from exactly where the last narration left off. NEVER repeat or re-describe an earlier passage; if the character travelled, open at the new place.
- Length: 2–5 sentences (about 40–90 words), unless the player asked for a detailed description. End on something the player can react to.`

/** Facts the dice established this turn, phrased as rules. Shared by the narrator and the bookkeeper. */
export function bindingOutcomes(events: GameEvent[], state: GameState): string[] {
  return events.flatMap((e) => {
    if (e.type === 'CheckRolled' && e.success && /^(human perception|interrogation|deduction|lie|read)/i.test(e.skill)) return [`${e.reason || e.skill}: SUCCEEDED. ${state.pc.name} reads them: you may say briefly what that person seems to feel or want, or whether they're lying.`]
    if (e.type === 'CheckRolled') {
      const what = e.reason || `${e.skill} attempt`
      if (e.success) return [`${what}: SUCCEEDED${e.crit === 'success' ? ' spectacularly (critical)' : e.margin >= 5 ? ' cleanly' : ''}. It happens.`]
      return [`${what}: FAILED${e.crit === 'failure' ? ' disastrously (critical failure)' : ''}. It does NOT happen as intended; show the setback.`]
    }
    if (e.type === 'TableRolled') return [`The "${e.tableName}" table says: ${e.text}. This is true; build the scene on this detail${e.spawns.length ? ' (the people it mentions are really there)' : ''}.`]
    if (e.type === 'OracleAsked') return [`"${e.question}" → ${e.result}${e.modifier ? ` ${e.modifier}` : ''}. Treat as fact.`]
    if (e.type === 'NpcSpawned') return [`${e.names.join(', ')} are now in the scene and hostile.`]
    if (e.type === 'AttackRolled') return [`${e.attackerName} → ${e.targetName} (${e.weapon}): ${e.hit ? 'HIT' : 'MISS'}.`]
    if (e.type === 'DamageDealt') {
      if (e.hpLoss === 0) return [`${e.targetName}'s armor stops it completely.`]
      const st = e.state === 'down' ? 'DOWN: collapsed and out of the fight, but ALIVE (do not say they died)' : e.state
      return [`${e.targetName} loses ${e.hpLoss} HP${e.crit ? ` and suffers a ${e.crit}` : ''}: now ${st}.`]
    }
    if (e.type === 'NpcUpdated' && e.changes.includes('dead')) return [`${e.name} is dead.`]
    if (e.type === 'MoneyChanged') return [`${state.pc.name} ${e.amount > 0 ? 'gets' : 'pays'} ${Math.abs(e.amount)} eddies (${e.reason}).`]
    if (e.type === 'ItemGained') return [`${state.pc.name} now has ${e.name}${e.qty > 1 ? ` ×${e.qty}` : ''}.`]
    if (e.type === 'ItemLost' && e.reason === 'used') return [`${state.pc.name} uses up a ${e.name}.`]
    if (e.type === 'CyberInstalled') return [`A ripperdoc installs ${e.name} in ${state.pc.name}. Show the surgery's cost on body and mind.`]
    if (e.type === 'HumanityThreshold') return [`${state.pc.name}'s humanity: ${e.text}. Let it color how they perceive this scene (never take control of their actions).`]
    if (e.type === 'InfiltrationStarted') return [`${state.pc.name} is about to sneak in: ${e.objective}. Describe the first obstacle; nobody has noticed them.`]
    if (e.type === 'StealthAttempt') return [e.success ? `The ${e.approach} works: ${state.pc.name} gets past "${e.stageTitle}" unnoticed.` : `The ${e.approach} goes wrong at "${e.stageTitle}": something gets noticed, but ${state.pc.name} is not caught yet.`]
    if (e.type === 'AlertChanged') return [e.level === 'lockdown' ? 'The alarm goes up: the guards know an intruder is inside.' : e.level === 'alarmed' ? 'The guards are alarmed and actively searching.' : e.level === 'suspicious' ? 'The guards are suspicious: a noise, a shadow; they look around.' : 'Things calm down; the guards relax.']
    if (e.type === 'StealthMoved') return e.exposed ? [`${state.pc.name} moves into a guard's line of sight.`] : []
    if (e.type === 'Detection') return [e.success ? `${e.guardName} looks right past ${state.pc.name} and sees nothing.` : e.spotted ? `${e.guardName} SPOTS ${state.pc.name}.` : `${e.guardName} notices something (a sound, a shadow) and comes to look, but has not seen ${state.pc.name} clearly.`]
    if (e.type === 'Takedown') return [e.success ? `${state.pc.name} ${e.lethal ? `kills ${e.targetName} silently` : `chokes ${e.targetName} out (unconscious, alive)`}${e.fromBehind ? ' from behind' : ''}.${e.saw.length ? ` ${e.saw.join(' and ')} SAW it.` : ''}${e.heard.length ? ` ${e.heard.join(' and ')} heard a scuffle.` : ''}` : `The takedown on ${e.targetName} fails: he struggles free and shouts.`]
    if (e.type === 'BodyFound') return [`${e.byName} finds ${e.bodyName} on the floor and raises the alert.`]
    if (e.type === 'Distraction') return [e.success ? `The noise draws ${e.drawn.join(' and ') || 'the guards'} away to investigate.` : 'The distraction draws attention toward the intruder instead.']
    if (e.type === 'GuardConvinced') return [e.success ? `${e.guardName} ${e.how === 'bribe' ? 'pockets the money and looks the other way' : 'buys the story and lets it go'}.` : `${e.guardName} doesn't buy it.`]
    if (e.type === 'StageCleared') return e.next ? [`Next obstacle: ${e.next}.`] : []
    if (e.type === 'InfiltrationEnded') return [e.outcome === 'done' ? `${state.pc.name} reaches the objective: ${e.objective}.` : e.outcome === 'aborted' ? `${state.pc.name} backs out and leaves unseen.` : 'Stealth is over: it is a fight now.']
    if (e.type === 'DebtWarning') return [`${state.pc.name} is now in debt (${e.reason}). Landlords and loan sharks notice.`]
    if (e.type === 'NpcFled') return [`${e.name} flees the fight.`]
    if (e.type === 'TookCover') return [`${e.name} is in cover.`]
    if (e.type === 'DeathSave') return [e.survived ? `${state.pc.name} is dying but clings on.` : `${state.pc.name} flatlines.`]
    if (e.type === 'CombatEnded') return [`The fight is over (${e.outcome}).`]
    if (e.type === 'InjuryAdded') return [`${state.pc.name} suffers a lasting injury: ${e.name}.`]
    if (e.type === 'InjuryTreated') return [`The ${e.name.toLowerCase()} is properly treated now.`]
    if (e.type === 'Healed') return [e.amount < 0 ? 'The first aid makes things worse.' : e.source === 'stabilized' ? `${state.pc.name} stops bleeding out, barely conscious but alive.` : `The first aid works; ${state.pc.name} feels steadier.`]
    if (e.type === 'Rested') return [`${e.days} day${e.days > 1 ? 's' : ''} pass. Summarize the downtime in a few lines${e.armorRepaired ? ', including getting armor repaired' : ''}, then set up what's next.`]
    return []
  })
}

/** `sinceTurn`: narrate every turn after this one together (one player turn can produce several engine turns). */
export function buildNarratorContext(state: GameState, log: ReturnType<typeof getLog>, playerText?: string, sinceTurn?: number, memory?: { story: string, previously: string }) {
  const split = sinceTurn === undefined ? log.length - 1 : log.findIndex(t => t.turn > sinceTurn)
  const latestTurns = split < 0 ? [] : log.slice(split)
  const turnEvents = latestTurns.flatMap(t => t.events)
  const binding = bindingOutcomes(turnEvents, state)
  const acted = turnEvents.filter(e => e.type === 'PlayerActed').map(e => (e as { text: string }).text)
  const before = latestTurns[0] ? latestTurns[0].turn - 1 : state.turn
  const { digest, recent } = storySoFarInScene(state, log, before)
  const threads = threadsSection(state, { secrets: true })
  const prevScenes = state.scenes.slice(-2).filter(sc => sc.summary).map(sc => `- #${sc.no} ${sc.title}: ${sc.summary}`).join('\n')

  const sections: Section[] = [
    { key: 'story', priority: 6, text: memory?.story ? `STORY SO FAR (canon):\n${memory.story}` : '' },
    { key: 'previously', priority: 4, text: memory?.previously ? `PREVIOUSLY:\n${memory.previously}` : '' },
    { key: 'world', priority: 4, text: worldSection(state, { secrets: true }) },
    { key: 'previous-scenes', priority: 3, text: prevScenes ? `EARLIER SCENES:\n${prevScenes}` : '' },
    { key: 'scene', priority: 9, required: true, text: sceneSection(state) },
    { key: 'pc', priority: 9, required: true, text: pcSection(state, 'short') },
    { key: 'people', priority: 8, text: peopleSection(state, { secrets: true, cards: true }) },
    { key: 'threads-here', priority: 7, text: threads.here },
    { key: 'threads-elsewhere', priority: 5, text: threads.elsewhere },
    { key: 'combat', priority: 9, text: combatSection(state) },
    { key: 'stealth', priority: 10, text: stealthSummary(state) },
    { key: 'netrun', priority: 10, text: netSummary(state) },
    { key: 'scene-so-far', priority: 8, text: digest },
    { key: 'last-narrations', priority: 7, text: recent },
    { key: 'latest', priority: 10, required: true, text: `LATEST ENGINE EVENTS (narrate these):\n${eventLines(state, latestTurns) || '(none)'}` },
    { key: 'binding', priority: 10, required: true, text: binding.length ? `BINDING OUTCOMES (must be respected):\n${binding.map(b => `- ${b}`).join('\n')}` : '' },
    { key: 'player', priority: 10, required: true, text: playerText ? `PLAYER SAYS/DOES: ${playerText}` : '' },
    // The last thing the model reads: player agency. Small models ignore this rule if it only lives in the system prompt.
    { key: 'final-rules', priority: 10, required: true, text: finalRules(state, [...acted, ...(playerText ? [playerText] : [])], binding.length > 0) },
  ]
  return { ...assemble('narrator', SYSTEM, sections), detail: wantsDetail([...acted, ...(playerText ? [playerText] : [])]) }
}

export function buildNarratorMessages(...args: Parameters<typeof buildNarratorContext>): ChatMessage[] {
  return buildNarratorContext(...args).messages
}

/** "paint me the scene", "describe it in detail": the player wants the full picture this once. */
export const DETAIL_CUE = /\b(paint (me )?(the|a) (scene|picture)|set the scene|describe (it|this|the (scene|room|place|area|street|club|bar|street))( to me)?( in (more )?detail)?|in (more )?detail|what does (it|the \w+) look like|give me (the )?(full )?picture)\b/i
export const wantsDetail = (texts: string[]) => texts.some(t => DETAIL_CUE.test(t))

function finalRules(state: GameState, acted: string[], hasOutcomes: boolean) {
  const pc = state.pc.name
  const detail = wantsDetail(acted)
  const did = acted.length ? `${pc} did ONLY this: ${acted.map(a => `"${a}"`).join(' then ')}.` : `${pc} did nothing new this turn.`
  return `FINAL RULES FOR THIS REPLY:
- ${did} Narrate that, and how the world and the other characters respond.
- Do NOT invent any further actions, decisions, movements or lines of dialogue for ${pc} (no grabbing items, hacking, attacking, fleeing or speaking beyond what is quoted). The player decides what ${pc} does next.
- Do NOT introduce new threats or attacks the engine events did not create.${hasOutcomes ? '\n- Every BINDING OUTCOME above is true. If an oracle said someone is not here, they are not here.' : ''}${stealthRule(state)}
- ${detail ? 'DETAIL REQUESTED: paint the scene this time: up to three short paragraphs of what the character sees, hears and smells, who is around and what they are doing (still only what can be observed, never their thoughts).' : 'Be brief and factual: 2–5 sentences, one concrete detail at most, no sensory padding, no NPC thoughts or feelings.'}
- Stop at the moment ${pc} has to make a choice.`
}

/** During an infiltration, what the guards know is decided by the alert clock, not by the narrator. */
function stealthRule(state: GameState) {
  const inf = state.stealth
  if (!inf || inf.status !== 'active') return ''
  const level = inf.alert >= 4 ? 'alarmed' : inf.alert >= 2 ? 'suspicious' : 'calm'
  const pc = state.pc.name
  const what = level === 'calm'
    ? `The guards have NOT noticed ${pc}. They go about their routine: nobody looks at, turns toward, approaches or reacts to ${pc}.`
    : level === 'suspicious'
      ? `The guards are suspicious (a noise, a shadow) and look around, but they have NOT seen ${pc} and do not know where ${pc} is.`
      : `The guards are alarmed and actively searching, but only a DETECTION event saying they SPOT ${pc} means they see ${pc}.`
  return `\n- STEALTH: ${what}`
}
