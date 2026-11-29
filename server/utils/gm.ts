import { z } from 'zod'
import { ActionSchema, type Action } from '~~/engine/dispatch'
import { DIFFICULTY_DV, STATS, type GameState } from '~~/engine/types'
import type { ContentRegistry } from '~~/engine/content/registry'
import { COMMON_SKILLS } from '~~/engine/skills'
import { APPROACH_IDS, APPROACHES, stealthSummary } from '~~/engine/stealth'
import { canJackIn, netSummary } from '~~/engine/netrun'
import { currentStep, pathLabel } from '~~/engine/threads'
import { assemble, bagSection, combatSection, eventLines, pcSection, peopleSection, sceneSection, threadsSection, type ContextReport, type Section } from './context'

// The GM planner decides WHAT to roll. It never sees or invents results.
// Output is constrained by a JSON schema built from what actually exists in this campaign.

const MAX_ROLLS = 3
/** Tables the GM may roll on its own: everything except internal sub-tables used only via {{table:}} refs. */
const GM_TABLE_CATEGORIES = new Set(['encounter', 'gig', 'npc', 'plot', 'scene', 'gm', 'loot', 'crawl', 'homebrew', 'misc'])

export function gmChoices(state: GameState, content: ContentRegistry, playerText = '') {
  const oracle = content.oracle(state.settings.oracle)
  const tables = [...content.tables.values()].map(t => t.item)
    .filter(t => GM_TABLE_CATEGORIES.has(t.category))
  return {
    skills: state.pc.skills.map(s => s.name),
    untrained: Object.keys(COMMON_SKILLS).filter(k => !state.pc.skills.some(s => s.name.toLowerCase() === k.toLowerCase())),
    likelihoods: oracle?.likelihoods.map(l => l.id) ?? ['even'],
    likelihoodLabels: oracle?.likelihoods.map(l => `${l.id} (${l.label})`) ?? [],
    tables,
    npcs: [...content.npcs.values()].map(n => n.item),
    inCombat: !!state.combat,
    foes: state.npcs.filter(n => n.status === 'active' && (n.hostile || state.combat?.order.some(c => c.id === n.id))),
    weapons: state.pc.weapons.map(w => w.name),
    /** in a fight, only offer the oracle when the player actually asks something */
    asksQuestion: playerText.includes('?'),
    injuries: state.pc.injuries ?? [],
    places: state.locations.filter(l => l.id !== state.locationId).map(l => l.id),
    sneaking: state.stealth?.status === 'active',
    tacticalStealth: state.stealth?.status === 'active' && !!state.stealth.tactical && !!state.scene?.map,
    guards: (state.stealth?.guardIds ?? []).filter(id => state.npcs.find(n => n.id === id)?.status === 'active'),
    shop: [...content.items.values()].map(i => i.item).filter(i => i.kind !== 'loot'),
    bag: (state.pc.inventory ?? []).filter(i => i.kind === 'consumable'),
    ...threadOptions(state),
    netrunning: state.netrun?.status === 'active',
    canJackIn: !canJackIn(state),
  }
}

/** Open steps of known threads the player can work on: their paths ("t3/s1/p2") and steps that still allow a plan B. */
export function threadOptions(state: GameState) {
  const live = state.threads.filter(t => t.status === 'open' && t.known !== false && currentStep(t))
  const paths: string[] = []
  const planB: string[] = []
  const lines: string[] = []
  for (const t of live.slice(0, 6)) {
    const st = currentStep(t)!
    const open = st.paths.filter(p => p.status === 'open')
    for (const p of open) paths.push(`${t.id}/${st.id}/${p.id}`)
    if (!st.paths.some(p => p.improvised)) planB.push(`${t.id}/${st.id}`)
    const ways = open.map(p => `    ${t.id}/${st.id}/${p.id}: ${pathLabel(p)}`)
    if (!st.paths.some(p => p.improvised)) ways.push(`    ${t.id}/${st.id}: (the player's own plan B, once)`)
    const failed = st.paths.filter(p => p.status === 'failed').map(p => p.text)
    if (failed.length) ways.push(`    already failed: ${failed.join('; ')}`)
    lines.push([`- "${t.title}" NOW: ${st.title}${st.critical ? '' : ' (optional)'}`, ...ways].join('\n'))
  }
  return { stepPaths: paths, planBSteps: planB, stepLines: lines.join('\n') }
}

function planSchema(c: ReturnType<typeof gmChoices>) {
  const str = (extra: object = {}) => ({ type: 'string', ...extra })
  const kind = (k: string) => str({ enum: [k] })
  // One strict shape per kind (anyOf), so the model cannot emit e.g. a check without a skill.
  const check = {
    type: 'object',
    properties: {
      kind: kind('check'),
      skill: str({ enum: [...c.skills, ...c.untrained, 'other'] }),
      difficulty: str({ enum: Object.keys(DIFFICULTY_DV) }),
      reason: str(),
      other_skill: str(),
      stat: str({ enum: [...STATS] }),
    },
    required: ['kind', 'skill', 'difficulty', 'reason'],
  }
  const oracle = {
    type: 'object',
    properties: { kind: kind('oracle'), question: str(), likelihood: str({ enum: c.likelihoods }), reason: str() },
    required: ['kind', 'question', 'likelihood', 'reason'],
  }
  const table = {
    type: 'object',
    properties: { kind: kind('table'), table: str({ enum: c.tables.map(t => t.id) }), reason: str() },
    required: ['kind', 'table', 'reason'],
  }
  const spawn = {
    type: 'object',
    properties: { kind: kind('spawn'), template: str({ enum: c.npcs.map(n => n.id) }), count: { type: 'integer', minimum: 1, maximum: 8 }, reason: str() },
    required: ['kind', 'template', 'count', 'reason'],
  }
  const foeIds = c.foes.map(n => n.id)
  const attack = {
    type: 'object',
    properties: {
      kind: kind('attack'),
      target: str({ enum: foeIds.length ? foeIds : ['none'] }),
      weapon: str({ enum: c.weapons.length ? c.weapons : ['none'] }),
      aim: str({ enum: ['body', 'head'] }),
      reason: str(),
    },
    required: ['kind', 'target', 'weapon', 'aim', 'reason'],
  }
  const move = {
    type: 'object',
    properties: { kind: kind('move'), direction: str({ enum: ['closer', 'away'] }), target: str({ enum: foeIds.length ? foeIds : ['none'] }), reason: str() },
    required: ['kind', 'direction', 'reason'],
  }
  const cover = { type: 'object', properties: { kind: kind('cover'), reason: str() }, required: ['kind', 'reason'] }
  const reloadK = { type: 'object', properties: { kind: kind('reload'), reason: str() }, required: ['kind', 'reason'] }
  const autoK = { type: 'object', properties: { kind: kind('autofire'), target: str({ enum: foeIds.length ? foeIds : ['none'] }), reason: str() }, required: ['kind', 'reason'] }
  const suppressK = { type: 'object', properties: { kind: kind('suppress'), reason: str() }, required: ['kind', 'reason'] }
  const throwK = { type: 'object', properties: { kind: kind('throw'), target: str({ enum: foeIds.length ? foeIds : ['none'] }), reason: str() }, required: ['kind', 'reason'] }
  const start = { type: 'object', properties: { kind: kind('start_combat'), reason: str() }, required: ['kind', 'reason'] }
  const travel = {
    type: 'object',
    properties: { kind: kind('travel'), to: str({ enum: c.places.length ? c.places : ['none'] }), reason: str() },
    required: ['kind', 'to', 'reason'],
  }
  const openInjuries = c.injuries.filter(i => !i.treated).map(i => i.id)
  const heal = {
    type: 'object',
    properties: {
      kind: kind('heal'),
      method: str({ enum: ['patch', 'stabilize', ...(openInjuries.length ? ['treat'] : [])] }),
      injury: str({ enum: openInjuries.length ? openInjuries : ['none'] }),
      reason: str(),
    },
    required: ['kind', 'method', 'reason'],
  }
  const restK = {
    type: 'object',
    properties: { kind: kind('rest'), days: { type: 'integer', minimum: 1, maximum: 30 }, repair_armor: { type: 'boolean' }, reason: str() },
    required: ['kind', 'days', 'repair_armor', 'reason'],
  }
  const buyK = {
    type: 'object',
    properties: { kind: kind('buy'), item: str({ enum: c.shop.map(i => i.id) }), qty: { type: 'integer', minimum: 1, maximum: 10 }, reason: str() },
    required: ['kind', 'item', 'qty', 'reason'],
  }
  const useK = {
    type: 'object',
    properties: { kind: kind('use_item'), item: str({ enum: c.bag.length ? c.bag.map(i => i.id) : ['none'] }), reason: str() },
    required: ['kind', 'item', 'reason'],
  }
  const approach = {
    type: 'object',
    properties: { kind: kind('approach'), approach: str({ enum: APPROACH_IDS }), reason: str() },
    required: ['kind', 'approach', 'reason'],
  }
  const loud = { type: 'object', properties: { kind: kind('go_loud'), reason: str() }, required: ['kind', 'reason'] }
  const abort = { type: 'object', properties: { kind: kind('abort_infiltration'), reason: str() }, required: ['kind', 'reason'] }
  const work = { type: 'object', properties: { kind: kind('look_for_work'), reason: str() }, required: ['kind', 'reason'] }
  const jackIn = { type: 'object', properties: { kind: kind('jack_in'), target: str(), security: str({ enum: ['lax', 'standard', 'tight'] }), reason: str() }, required: ['kind', 'target', 'security', 'reason'] }
  const infiltrate = { type: 'object', properties: { kind: kind('infiltrate'), objective: str(), reason: str() }, required: ['kind', 'objective', 'reason'] }
  const threadPath = { type: 'object', properties: { kind: kind('thread_path'), path: str({ enum: c.stepPaths.length ? c.stepPaths : ['none'] }), reason: str() }, required: ['kind', 'path', 'reason'] }
  const planB = {
    type: 'object',
    properties: { kind: kind('plan_b'), step: str({ enum: c.planBSteps.length ? c.planBSteps : ['none'] }), skill: str({ enum: [...c.skills, ...c.untrained] }), difficulty: str({ enum: Object.keys(DIFFICULTY_DV) }), reason: str() },
    required: ['kind', 'step', 'skill', 'difficulty', 'reason'],
  }
  if (c.tacticalStealth && !c.inCombat) {
    const guardEnum = c.guards.length ? c.guards : ['none']
    const k = (name: string, extra: Record<string, object> = {}, req: string[] = []) => ({ type: 'object', properties: { kind: kind(name), ...extra, reason: str() }, required: ['kind', ...req, 'reason'] })
    const tacticalKinds = [
      k('step'), k('wait'), k('distract'),
      k('takedown', { target: str({ enum: guardEnum }), lethal: { type: 'boolean' } }, ['target', 'lethal']),
      k('trick', { trick: str({ enum: ['hack', 'bluff', 'bribe'] }) }, ['trick']),
      k('complete', { approach: str({ enum: APPROACH_IDS }) }, ['approach']),
      loud, abort, ...(c.asksQuestion ? [oracle] : []),
    ]
    return { type: 'object', properties: { rolls: { type: 'array', maxItems: 1, items: { anyOf: tacticalKinds } } }, required: ['rolls'] }
  }
  if (c.netrunning) {
    const net = { type: 'object', properties: { kind: kind('net'), action: str({ enum: ['backdoor', 'slide', 'zap', 'eyedee', 'control', 'jackout'] }), reason: str() }, required: ['kind', 'action', 'reason'] }
    return { type: 'object', properties: { rolls: { type: 'array', maxItems: 1, items: { anyOf: [net, ...(c.asksQuestion ? [oracle] : [])] } } }, required: ['rolls'] }
  }
  if (c.sneaking && !c.inCombat) {
    return { type: 'object', properties: { rolls: { type: 'array', maxItems: 1, items: { anyOf: [approach, loud, abort, ...(c.asksQuestion ? [oracle] : [])] } } }, required: ['rolls'] }
  }
  const kinds: object[] = c.inCombat
    ? [attack, move, cover, reloadK, autoK, suppressK, throwK, check, heal, ...(c.bag.length ? [useK] : []), ...(c.asksQuestion ? [oracle] : [])]
    : [check, oracle, table, spawn, start, heal, restK, buyK, infiltrate, ...(c.bag.length ? [useK] : []), ...(c.places.length ? [travel] : []), ...(c.stepPaths.length ? [threadPath] : []), work, ...(c.canJackIn ? [jackIn] : []), ...(c.planBSteps.length ? [planB] : [])]
  if (!c.inCombat && c.foes.length) kinds.push(attack)
  return {
    type: 'object',
    properties: { rolls: { type: 'array', maxItems: c.inCombat ? 1 : MAX_ROLLS, items: { anyOf: kinds } } },
    required: ['rolls'],
  }
}

const PlanItem = z.object({
  path: z.string().optional(),
  step: z.string().optional(),
  action: z.string().optional(),
  security: z.string().optional(),
  kind: z.enum(['reload', 'autofire', 'suppress', 'throw', 'net', 'jack_in', 'look_for_work', 'thread_path', 'plan_b', 'check', 'oracle', 'table', 'spawn', 'attack', 'move', 'cover', 'start_combat', 'heal', 'rest', 'travel', 'buy', 'use_item', 'approach', 'go_loud', 'abort_infiltration', 'infiltrate', 'step', 'wait', 'distract', 'takedown', 'trick', 'complete']),
  lethal: z.boolean().optional(),
  trick: z.enum(['hack', 'bluff', 'bribe']).optional(),
  approach: z.string().optional(),
  objective: z.string().optional(),
  item: z.string().optional(),
  qty: z.number().int().optional(),
  to: z.string().optional(),
  method: z.enum(['patch', 'stabilize', 'treat']).optional(),
  injury: z.string().optional(),
  days: z.number().int().optional(),
  repair_armor: z.boolean().optional(),
  target: z.string().optional(),
  weapon: z.string().optional(),
  aim: z.enum(['body', 'head']).optional(),
  direction: z.enum(['closer', 'away']).optional(),
  reason: z.string().default(''),
  skill: z.string().optional(),
  other_skill: z.string().optional(),
  stat: z.enum(STATS).optional(),
  difficulty: z.string().optional(),
  question: z.string().optional(),
  likelihood: z.string().optional(),
  table: z.string().optional(),
  template: z.string().optional(),
  count: z.number().int().optional(),
})
const Plan = z.object({ rolls: z.array(z.unknown()).default([]) })

export interface GmPlan {
  assessment: string
  actions: Action[]
  dropped: string[]
}

function combatPrompt(c: ReturnType<typeof gmChoices>) {
  return `You are the Game Master's rules brain for a solo cyberpunk tabletop game, during a FIGHT. Output JSON only.
It is the player character's turn. Turn what they describe into exactly ONE action (or none if they only talk):
- "attack": shoot or strike a foe. Pick the target id from the combat list (the one they name, else the closest), the weapon they use (guns at range, blades/fists only at melee range), aim "head" only if they say so (harder to hit, double damage).
- "move": "closer" to close distance (needed for melee) or "away" to retreat/flee; give the target id when moving relative to one foe.
- "cover": duck behind something solid.
- "reload": reload a gun. "autofire": spray a burst at one foe (needs an SMG or assault rifle). "suppress": lay down fire so they keep their heads down. "throw": throw a grenade at a foe.
- "heal": "patch" to bandage wounds (First Aid), "stabilize" if they are dying, "treat" a critical injury. Uses their turn.
- "check": anything else that takes their turn (hack a turret, intimidate them into surrendering, climb out a window). Use the skill matching the action.
- "oracle": only if they ask a question about the battlefield.
The engine then runs every enemy turn by itself. Never add enemies or end the fight yourself.

Examples:
"I shoot the closest ganger" → [{"kind":"attack","target":"<id>","weapon":"Heavy Pistol","aim":"body","reason":"shooting the nearest threat"}]
"I go for a headshot on the lieutenant" → [{"kind":"attack","target":"<id>","weapon":"Heavy Pistol","aim":"head","reason":"aimed headshot"}]
"I rush him with my knife" (he is at close range) → [{"kind":"move","direction":"closer","target":"<id>","reason":"closing to knife range"}]
"I dive behind the car" → [{"kind":"cover","reason":"taking cover behind the car"}]
"I duck behind the dumpster" → [{"kind":"cover","reason":"dumpster as cover"}]
"I patch myself up" → [{"kind":"heal","method":"patch","reason":"field dressing under fire"}]`
}

function stealthPrompt() {
  return `You are the Game Master's rules brain for a solo cyberpunk tabletop game, during a STEALTH INFILTRATION. Output JSON.
Turn what the player describes into exactly ONE choice:
- "approach": how they get past the current obstacle: ${APPROACH_IDS.map(a => `${a} (${APPROACHES[a].skill})`).join(', ')}.
  sneak = slip past unseen; distract = make noise, a fake call, a thrown bottle; hack = loop cameras or open an electronic lock; bluff = talk your way past someone; bribe = pay someone off; lockpick = a mechanical lock; climb = vents, fire escapes, rooftops.
- "go_loud": they start shooting or charge in. "abort_infiltration": they give up and leave.
- "oracle": only if they ask a question about the situation.
Examples: "I wait for the guard to turn and slip behind the crates" → [{"kind":"approach","approach":"sneak","reason":"slipping behind the crates"}]
"I call the front desk pretending to be maintenance" → [{"kind":"approach","approach":"bluff","reason":"fake maintenance call"}]
"Screw this, I shoot him" → [{"kind":"go_loud","reason":"opening fire"}]`
}

function tacticalStealthPrompt(state: GameState) {
  const guards = (state.stealth?.guardIds ?? []).map(id => state.npcs.find(n => n.id === id)).filter(n => n?.status === 'active')
  const pc = state.scene?.map?.tokens.pc
  const where = (id: string) => { const p = state.scene?.map?.tokens[id]; return p && pc ? `${Math.max(Math.abs(p.x - pc.x), Math.abs(p.y - pc.y)) * 2} m away` : '' }
  return `You are the Game Master's rules brain for a solo cyberpunk tabletop game, during a TACTICAL STEALTH infiltration on a map. Output JSON.
Each turn the character does ONE thing:
- "step": creep one step toward the objective. "wait": stay still, hide, watch.
- "takedown": grab an adjacent guard from behind (lethal true only if they say kill/stab/knife). Guards: ${guards.map(g => `${g!.id}=${g!.name} (${where(g!.id)})`).join(', ') || 'none'}.
- "distract": throw something, make a noise elsewhere. "trick": hack (loop cameras), bluff (talk to a guard who sees them), bribe.
- "complete": they are at the objective and do the job (hack a terminal, pick the safe, …): give the approach.
- "go_loud" / "abort_infiltration".
Examples: "I creep closer" → [{"kind":"step","reason":"creeping"}]; "I wait for him to turn around" → [{"kind":"wait","reason":"waiting"}]; "I choke out the guard" → [{"kind":"takedown","target":"<id>","lethal":false,"reason":"choke-out"}]`
}

function netPrompt() {
  return `You are the Game Master's rules brain during a NETRUN (the character is jacked into a network). Output JSON.
Turn what the player describes into ONE net action: "backdoor" = break a password gate or the root; "slide" = slip past ICE, or skip a file/control node; "zap" = attack ICE; "eyedee" = search a file node; "control" = take over a control node (cameras, doors, turrets); "jackout" = leave the Net.
Examples: "I crack the gate" → [{"kind":"net","action":"backdoor","reason":"breaking the gate"}]; "I fry the ICE" → [{"kind":"net","action":"zap","reason":"attacking the ICE"}]; "I get out" → [{"kind":"net","action":"jackout","reason":"leaving"}]`
}

function systemPrompt(c: ReturnType<typeof gmChoices>, state?: GameState) {
  if (c.netrunning) return netPrompt()
  if (c.tacticalStealth && !c.inCombat && state) return tacticalStealthPrompt(state)
  if (c.sneaking && !c.inCombat) return stealthPrompt()
  if (c.inCombat) return combatPrompt(c)
  return `You are the Game Master's rules brain for a solo cyberpunk tabletop game. You do NOT narrate here.
Given what the player just did, decide which dice the engine should roll. Output JSON only.

Use at most ${MAX_ROLLS} rolls, and often zero. Kinds:
- "check": the player character attempts something risky or uncertain, where failure is interesting. Pick the skill that matches the ACTION, even if the character is untrained in it (untrained = level 0). Common matches: locks → Pick Lock; threats → Intimidation; lying → Acting; talking someone round → Persuasion; spotting/searching → Perception; reading people → Human Perception; hacking a door panel/cameras → Electronics/Security Tech; climbing/running/jumping → Athletics; hiding/sneaking → Stealth; shooting → Handgun / Shoulder Arms. Then a "difficulty":
  everyday (13), difficult (15), professional (17), heroic (21), incredible (24), legendary (29). Most street tasks are difficult or professional.
- "oracle": a yes/no question about the world that you are unsure about (is the guard alone? is the door locked?). Phrase it as a question, choose a likelihood that fits the fiction: ${c.likelihoodLabels.join(', ')}.
- "table": roll a table whenever its "use when" fits what the player does (see TABLES below): searching a body, looking around a new place, meeting a stranger, exploring room by room, an open "what/how much" question. Tables give the details; do not make them up. Use the table id.
- "start_combat": a fight breaks out with hostiles already present (listed under PRESENT NPCS, or spawned in this same answer). Use it together with "spawn" when new enemies jump the player, or alone when present enemies turn violent. If the player opens fire, an "attack" also starts the fight.
- "spawn": put enemies into the engine when a fight starts or hostiles confront the player.
- "heal": the character tends their own wounds. "patch" = First Aid on wounds (once per scene), "stabilize" = they are dying (HP below 1), "treat" = fix a critical injury (give its id).
- "buy": the character buys something from the catalog (only where buying makes sense: a shop, a market, a fixer, a vending machine). Pick the closest catalog item.
- "use_item": the character uses a consumable from their bag (med kit, stim).
- "travel": the character goes to one of the known places (use its id from the WORLD notes). Use it whenever they head somewhere listed; it can be combined with an oracle about what they find there.
- "infiltrate": the character wants to SNEAK IN somewhere guarded to do something (steal, plant, reach someone) without a fight. Give the objective. The engine then plans the stages.
- "jack_in": the character (with a deck and neural jacks) jacks into a building's or device's network. Give the target and how well it's protected.
- "look_for_work": the character asks fixers or contacts for a job / checks the gig board.
- "thread_path": the player does one of the listed WAYS for a thread's current step (see THREAD STEPS). Give its id. The engine rolls/charges/starts the fight itself; do not add a separate check for it.
- "plan_b": the player tries their OWN approach to a thread's current step (not one of the listed ways). Give the step id, the skill that fits and a difficulty. Allowed once per step: if it fails and no ways are left, the thread may hit a dead end.
- "rest": downtime — sleep it off, lie low, visit a ripperdoc, spend days recovering. "days" = how long; "repair_armor" true if they get armor fixed or replaced. If the story already mentions guards/gangers who are NOT listed under PRESENT NPCS and they now matter, spawn them with the closest template.

The player cannot see the THREAD STEPS. Whenever what they do moves a thread's current step forward, choose "thread_path" if it fits one of the listed ways (even loosely: same idea, different words), otherwise "plan_b" (their own approach). Use a plain "check" only when no thread step is involved.
Do not roll for trivial actions, pure talk with no stakes, or things already decided by earlier rolls. Never roll for NPC dialogue alone.
If the player ASKS about the world ("is anyone there?", "is it locked?"), that is an "oracle" roll, unless a skill like Perception is clearly the point.
If the player sneaks, climbs, hacks, picks, persuades, lies, shoots, dodges or fights, that is a "check".

Examples (player → rolls):
"I sneak past the guards to the stairs" → [{"kind":"check","skill":"Stealth","difficulty":"professional","reason":"sneaking past alert guards"}]
"Is the back door locked?" → [{"kind":"oracle","question":"Is the back door locked?","likelihood":"likely","reason":"unknown fact about the world"}]
"I search the desk for anything useful" → [{"kind":"check","skill":"Perception","difficulty":"difficult","reason":"searching a cluttered desk"}]
"I pick the lock" → [{"kind":"check","skill":"Pick Lock","difficulty":"difficult","reason":"picking a standard lock"}]
"I point my gun at him and tell him to back off" → [{"kind":"check","skill":"Intimidation","difficulty":"difficult","reason":"forcing the guard to back down"}]
"I order a drink and chat with the bartender" → []
"I go through the dead ganger's pockets" → [{"kind":"table","table":"street.pockets","reason":"searching the body"}]
"I look around the club" → [{"kind":"table","table":"street.scene-detail","reason":"what's going on here"}]
"A stranger sits down next to me" → [{"kind":"table","table":"opse.npc","reason":"who is this stranger"}]
"I grab a couple of stims from the vendor" → [{"kind":"buy","item":"stim","qty":2,"reason":"stocking up"}]
"I slap a med kit on the wound" (bag has i3 = Med Kit) → [{"kind":"use_item","item":"i3","reason":"patching up with a med kit"}]
"I head over to the market to find the doc" (market id l-gray-market) → [{"kind":"travel","to":"l-gray-market","reason":"going to see the doc"}]
"I bandage the cut on my arm" → [{"kind":"heal","method":"patch","reason":"bandaging the arm"}]
"I set my broken ribs" (injury i1 = Broken ribs) → [{"kind":"heal","method":"treat","injury":"i1","reason":"setting the ribs"}]
"I lie low at my place for a few days and get my jacket fixed" → [{"kind":"rest","days":3,"repair_armor":true,"reason":"recovering at home"}]
"I draw on the guards" (guards were established earlier but are not in PRESENT NPCS) → [{"kind":"spawn","template":"corp-security","count":2,"reason":"the guards from earlier become combatants"},{"kind":"start_combat","reason":"guns are out"}]
"Gangers jump me in the alley" → [{"kind":"spawn","template":"street-punk","count":3,"reason":"alley ambush"},{"kind":"start_combat","reason":"ambush"}]
"I kick in the door, gun up" (nobody present yet) → [{"kind":"oracle","question":"Is anyone inside?","likelihood":"likely","reason":"who is behind the door"}]

TABLES you can roll (id — use when):
${c.tables.filter(t => t.use).map(t => `- ${t.id} — ${t.use!.when}`).join('\n')}
${c.tables.filter(t => !t.use).length ? `Other tables: ${c.tables.filter(t => !t.use).map(t => t.id).join(', ')}` : ''}

Enemy templates:
${c.npcs.map(n => `- ${n.id}: ${n.name} (${n.tier})`).join('\n')}`
}

function gmChoicesSteps(state: GameState) {
  const { stepLines } = threadOptions(state)
  return stepLines ? `THREAD STEPS (HIDDEN FROM THE PLAYER: they don't know these ways exist; it's your job to notice when what they do fits one):\n${stepLines}` : ''
}

function plannerSections(state: GameState, recentLog: ReturnType<typeof getLog>, playerText: string, memory?: { story: string, previously: string }): Section[] {
  const threads = threadsSection(state, { secrets: false })
  const recent = recentLog.slice(-3)
  const recentText = recent.length
    ? `RECENT:\n${eventLines(state, recent)}${recent.at(-1)?.narration.length ? `\n  narrator: ${recent.at(-1)!.narration.at(-1)!.slice(0, 300)}` : ''}`
    : ''
  const places = state.locations.filter(l => l.id !== state.locationId).map(l => `${l.id}=${l.name}`).join('; ')
  return [
    { key: 'pc', priority: 10, required: true, text: pcSection(state, 'sheet') },
    { key: 'gear', priority: 7, text: bagSection(state) },
    { key: 'scene', priority: 9, required: true, text: sceneSection(state) },
    { key: 'people', priority: 8, text: peopleSection(state, { secrets: false, cards: false }) },
    { key: 'combat', priority: 9, text: combatSection(state) },
    { key: 'stealth', priority: 10, text: stealthSummary(state) },
    { key: 'netrun', priority: 10, text: netSummary(state) },
    { key: 'threads-here', priority: 6, text: threads.here },
    { key: 'thread-steps', priority: 8, text: gmChoicesSteps(state) },
    { key: 'places', priority: 5, text: places ? `KNOWN PLACES (for travel): ${places}` : '' },
    { key: 'recent', priority: 6, text: recentText },
    { key: 'story', priority: 2, text: memory?.story ? `STORY SO FAR: ${memory.story}` : '' },
    { key: 'player', priority: 10, required: true, text: `PLAYER DOES: ${playerText}` },
  ]
}

export async function planTurn(state: GameState, content: ContentRegistry, recentLog: ReturnType<typeof getLog>, playerText: string, memory?: { story: string, previously: string }): Promise<GmPlan & { raw: string, ms?: number, context: ContextReport, infiltrate?: string }> {
  const c = gmChoices(state, content, playerText)
  const built = assemble('planner', systemPrompt(c, state), plannerSections(state, recentLog, playerText, memory))
  const out = await ollamaChat(built.messages, { format: planSchema(c), temperature: 0.3 })
  const context = { ...built.report, promptTokens: out.promptTokens, ms: out.ms }

  let parsed: z.infer<typeof Plan>
  try { parsed = Plan.parse(JSON.parse(out.text)) }
  catch { return { assessment: 'GM returned invalid JSON', actions: [], dropped: ['GM returned invalid JSON'], raw: out.text, ms: out.ms, context } }

  const actions: Action[] = []
  const dropped: string[] = []
  let infiltrate: string | undefined
  for (const raw of parsed.rolls.slice(0, MAX_ROLLS)) {
    const item = PlanItem.safeParse(raw)
    if (!item.success) { dropped.push(`unreadable roll: ${JSON.stringify(raw)}`); continue }
    const r = item.data
    let candidate: unknown
    switch (r.kind) {
      case 'look_for_work': candidate = { type: 'gig.board' }; break
      case 'jack_in': candidate = { type: 'netrun.start', target: (r.target || r.reason || 'the local network').slice(0, 120), security: r.security ?? 'standard' }; break
      case 'net': candidate = { type: 'netrun.act', action: r.action ?? 'backdoor' }; break
      case 'thread_path': {
        const [tid, sid, pid] = (r.path ?? '').split('/')
        if (!tid || !pid) { dropped.push('thread_path without a path'); continue }
        candidate = { type: 'thread.attempt', id: tid, stepId: sid, pathId: pid }
        break
      }
      case 'plan_b': {
        const [tid, sid] = (r.step ?? '').split('/')
        if (!tid) { dropped.push('plan_b without a step'); continue }
        candidate = { type: 'thread.improvise', id: tid, stepId: sid, text: (r.reason || playerText).slice(0, 200), skill: r.skill, difficulty: r.difficulty ?? 'difficult' }
        break
      }
      case 'check': {
        const skill = r.skill === 'other' || !r.skill ? r.other_skill : r.skill
        candidate = { type: 'check', skill, stat: r.stat, difficulty: r.difficulty, reason: r.reason }
        break
      }
      case 'oracle': candidate = { type: 'oracle.ask', question: r.question || r.reason, likelihood: r.likelihood ?? 'even' }; break
      case 'table': candidate = { type: 'table.roll', tableId: r.table, reason: r.reason }; break
      case 'spawn': candidate = { type: 'npc.spawn', template: r.template, count: Math.min(r.count ?? 1, 8), reason: r.reason }; break
      case 'attack': {
        // "closest/nearest" is a rule question, not a judgement call: let the engine pick by range.
        const nearest = /\b(closest|nearest)\b/i.test(playerText)
        candidate = { type: 'combat.attack', target: nearest || r.target === 'none' ? undefined : r.target, weapon: r.weapon === 'none' ? undefined : r.weapon, aim: /\bhead/i.test(playerText) ? 'head' : (r.aim ?? 'body') }
        break
      }
      case 'move': candidate = { type: 'combat.move', direction: r.direction ?? 'closer', target: r.target === 'none' ? undefined : r.target }; break
      case 'cover': candidate = { type: 'combat.cover' }; break
      case 'reload': candidate = { type: 'combat.reload' }; break
      case 'autofire': candidate = { type: 'combat.autofire', target: r.target === 'none' ? undefined : r.target }; break
      case 'suppress': candidate = { type: 'combat.suppress' }; break
      case 'throw': candidate = { type: 'combat.throw', target: r.target === 'none' ? undefined : r.target }; break
      case 'start_combat': candidate = { type: 'combat.start', reason: r.reason }; break
      case 'heal': {
        // If the player names one of their open injuries ("set my ribs"), that's treatment, whatever the model picked.
        const named = (state.pc.injuries ?? []).find(i => !i.treated && i.name.toLowerCase().split(/\W+/).some(w => w.length > 3 && playerText.toLowerCase().includes(w)))
        if (named && r.method !== 'stabilize') { candidate = { type: 'heal.treat', injuryId: named.id, self: true }; break }
        candidate = r.method === 'stabilize' ? { type: 'heal.stabilize', self: true }
          : r.method === 'treat' ? { type: 'heal.treat', injuryId: r.injury === 'none' ? undefined : r.injury, self: true }
            : { type: 'heal.patch' }
        break
      }
      case 'travel': candidate = { type: 'location.enter', id: r.to }; break
      case 'buy': candidate = { type: 'item.buy', itemId: r.item, qty: Math.min(Math.max(r.qty ?? 1, 1), 10) }; break
      case 'use_item': candidate = { type: 'item.use', invId: r.item }; break
      case 'approach': candidate = { type: 'stealth.attempt', approach: r.approach }; break
      case 'step': candidate = { type: 'stealth.advance' }; break
      case 'wait': candidate = { type: 'stealth.wait' }; break
      case 'distract': candidate = { type: 'stealth.distract' }; break
      case 'takedown': candidate = { type: 'stealth.takedown', target: r.target, lethal: !!r.lethal || /\b(kill|stab|knife|slit|snap)\b/i.test(playerText) }; break
      case 'trick': candidate = { type: 'stealth.trick', approach: r.trick ?? 'bluff' }; break
      case 'complete': candidate = { type: 'stealth.complete', approach: r.approach ?? 'hack' }; break
      case 'go_loud': candidate = { type: 'stealth.loud' }; break
      case 'abort_infiltration': candidate = { type: 'stealth.abort' }; break
      case 'infiltrate': infiltrate = (r.objective || r.reason || '').slice(0, 300) || 'get in unseen'; continue
      case 'rest': candidate = { type: 'rest', days: Math.min(Math.max(r.days ?? 1, 1), 30), repairArmor: r.repair_armor ?? false }; break
    }
    const a = ActionSchema.safeParse(candidate)
    if (!a.success) { dropped.push(`${r.kind}: ${a.error.issues[0]?.message}`); continue }
    // reference checks the schema can't do
    const act = a.data
    if (act.type === 'table.roll' && !content.table(act.tableId)) { dropped.push(`unknown table ${act.tableId}`); continue }
    if (act.type === 'npc.spawn' && !content.npc(act.template)) { dropped.push(`unknown enemy ${act.template}`); continue }
    if (act.type === 'check' && !state.pc.skills.some(s => s.name.toLowerCase() === act.skill.toLowerCase()) && !act.stat && !COMMON_SKILLS[act.skill]) {
      dropped.push(`unskilled ${act.skill} without a stat`); continue
    }
    actions.push(act)
  }
  const label = (a: Action) => 'reason' in a && a.reason ? a.reason : ({ 'combat.attack': 'attack', 'combat.move': 'move', 'combat.cover': 'take cover', 'combat.start': 'fight starts', 'location.enter': 'travel', 'stealth.advance': 'creep forward', 'stealth.wait': 'wait', 'stealth.distract': 'distract', 'stealth.takedown': 'takedown', 'stealth.complete': 'objective', 'item.buy': 'buy', 'item.use': 'use item', 'heal.patch': 'first aid', 'heal.stabilize': 'stabilize', 'heal.treat': 'treat injury', 'rest': 'rest', 'thread.attempt': 'work the job', 'thread.improvise': 'own plan' } as Record<string, string>)[a.type] ?? a.type
  const assessment = actions.length ? actions.map(label).join('; ') : 'No roll needed.'
  return { assessment: infiltrate ? `plan an infiltration: ${infiltrate}` : assessment, actions, dropped, raw: out.text, ms: out.ms, context, infiltrate }
}
