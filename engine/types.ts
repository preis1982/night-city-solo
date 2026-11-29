// Canonical game state. The engine is the ONLY writer of this structure.
// The LLM reads a projection of it and may propose changes via validated fields.

export type Suit = 'clubs' | 'diamonds' | 'spades' | 'hearts'
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 'J' | 'Q' | 'K' | 'A'
export type Card = { joker: true } | { joker?: false, rank: Rank, suit: Suit }

/** Cyberpunk reskin of the OPSE suit domains. */
export type Domain = 'Physical' | 'Technical' | 'Net' | 'Street'

export type Likelihood = 'likely' | 'even' | 'unlikely'

import type { SceneMap } from './grid'

export type Attitude = 'hostile' | 'unfriendly' | 'neutral' | 'friendly' | 'allied'
export const ATTITUDES: Attitude[] = ['hostile', 'unfriendly', 'neutral', 'friendly', 'allied']

/** One way through a thread step (see engine/threads.ts). */
export interface StepPath {
  id: string
  text: string
  kind: 'check' | 'pay' | 'item' | 'fight' | 'go'
  skill?: string
  difficulty?: Difficulty
  cost?: number
  item?: string
  enemy?: string
  count?: number
  locationId?: string
  status: 'open' | 'done' | 'failed'
  /** the player's own plan B (one per step) */
  improvised?: boolean
  /** the main plot's last resort after every other path failed */
  hardWay?: boolean
}

export interface ThreadStep {
  id: string
  title: string
  /** longer description (the main plot's beat) */
  detail?: string
  status: 'open' | 'done' | 'failed'
  /** failing every path of a critical step is a dead end for a side thread */
  critical: boolean
  /** something the engine does when the step is done */
  effect?: 'recover-gear' | 'clear-heat'
  paths: StepPath[]
  outcome?: string
}

export interface Thread {
  id: string
  title: string
  /** failed = hit a dead end (critical step failed or deadline passed) */
  status: 'open' | 'resolved' | 'abandoned' | 'failed'
  progress: number
  notes: string[]
  /** main plot vs side quest (absent on hand-made threads) */
  kind?: 'main' | 'side'
  summary?: string
  /** what it takes to wrap it up */
  goal?: string
  /** main plot beats, in order; progress indexes into them */
  stages?: string[]
  reward?: string
  /** how this side thread ties into the main plot (GM-only until resolved) */
  plotLink?: string
  giverId?: string
  npcIds?: string[]
  locationIds?: string[]
  factionIds?: string[]
  /** false = the player hasn't learned about it yet */
  known?: boolean
  /** ordered steps with alternative paths; threads without steps are purely narrative */
  steps?: ThreadStep[]
  /** what completes it, in words */
  requirement?: string
  /** a new thread that opens if this one dead-ends */
  fallout?: { title: string, summary: string, goal: string }
  /** why it dead-ended */
  deadEnd?: string
  /** eddies paid when it's completed */
  pay?: number
  /** in-game date after which it dead-ends */
  deadline?: string
  /** the step planner gave up on it (it stays a narrative thread) */
  planFailed?: boolean
  /** the 'Wanted' thread opened by high police heat */
  wanted?: boolean
  /** a fixer's job (from the gig board) */
  gig?: { client: string, risk: number, templateId: string }
  /** a fight started by one of its paths, resolved when the fight ends */
  pendingFight?: { stepId: string, pathId: string }
}

export interface Faction {
  id: string
  name: string
  kind: string
  goal: string
  attitude: Attitude
  leaderId?: string
  notes: string[]
  secret?: string
  known: boolean
  /** progress toward its goal (engine/clocks.ts) */
  clock?: { filled: number, size: number, moves: number }
}

export interface Location {
  id: string
  name: string
  district: string
  description: string
  visited: boolean
  notes: string[]
  /** a safehouse: somewhere the character can lie low (shown as a mode in the UI, told to the GM) */
  safe?: boolean
  /** who sells here: gear/ammo/consumables, cyberware installs, or both */
  vendor?: VendorType
  /** how the GM described this place for the map builder (kept so we can rebuild with a new seed) */
  mapSpec?: import('./mapbuild').LayoutSpec
  /** the saved layout: walls and props, reused on every visit */
  mapLayout?: import('./mapbuild').SavedLayout
}

/** who sells what: general store, gun shop, black market (anything, at a markup), ripperdoc (chrome + medical), or both general and ripperdoc */
export type VendorType = 'general' | 'gunshop' | 'blackmarket' | 'ripperdoc' | 'both'
export const VENDOR_TYPES: VendorType[] = ['general', 'gunshop', 'blackmarket', 'ripperdoc', 'both']

export interface GigOffer {
  id: string
  templateId: string
  title: string
  summary: string
  goal: string
  client: string
  risk: number
  pay: number
  /** days to do it once taken */
  days: number
  vars: Record<string, string>
  expires: string
}

export interface World {
  premise: string
  tone: string
  bigBad: { kind: 'npc' | 'faction', id: string }
  plotThreadId: string
}

export interface Npc {
  id: string
  name: string
  role?: string
  attitude?: string
  notes: string[]
  lastSeenScene?: number
  /** set when spawned from a compendium template */
  templateId?: string
  tier?: 'mook' | 'lieutenant' | 'miniboss' | 'boss'
  hp?: number
  maxHp?: number
  armor?: { head: number, body: number }
  status?: 'active' | 'fled' | 'down' | 'dead'
  hostile?: boolean
  description?: string
  factionId?: string
  /** where they can usually be found */
  locationId?: string
  /** the date they were last called (contacts take one call a day) */
  lastCalled?: string
  /** on the player's side in a fight (crew) */
  ally?: boolean
  /** stepped in for one fight only */
  tempAlly?: boolean
  plotRole?: 'key' | 'big-bad' | 'contact' | 'minor'
  /** GM-only */
  secret?: string
  /** has the player met them? */
  known?: boolean
}

export const STATS = ['INT', 'REF', 'DEX', 'TECH', 'COOL', 'WILL', 'LUCK', 'MOVE', 'BODY', 'EMP'] as const
export type Stat = typeof STATS[number]

export interface PcSkill { name: string, stat: Stat, level: number }

export type WeaponClass = 'handgun' | 'smg' | 'shotgun' | 'rifle' | 'melee' | 'brawl'
export interface Weapon {
  name: string, skill: string, damage: string, rof: number, class?: WeaponClass, notes?: string
  /** rounds per magazine (guns); missing = the class default */
  magazine?: number
  /** rounds left in the magazine (the player's guns only) */
  loaded?: number
  /** loaded with armor-piercing rounds: armor counts half */
  ap?: boolean
}

/** Distance from the player character. Combat is solo-centric: only PC↔NPC distance matters. */
export const RANGE_BANDS = ['melee', 'close', 'medium', 'far'] as const
export type RangeBand = typeof RANGE_BANDS[number]

export interface Combatant {
  /** 'pc' or an npc id */
  id: string
  initiative: number
  band: RangeBand
  cover: boolean
  /** pinned down by suppressive fire or a flashbang: loses their next attack */
  pinned?: boolean
  /** ally perks already used this fight */
  healsGiven?: number
  stabilizedPc?: boolean
  hacked?: boolean
  /** times this combatant already asked the oracle about fleeing / backup */
  checkedFlee?: boolean
  calledBackup?: boolean
}

export interface CombatState {
  /** the winners already decided what happens to the downed character */
  fateDecided?: boolean
  round: number
  order: Combatant[]
  turn: number
  log: string[]
}

export interface PlayerCharacter {
  name: string
  role: string
  stats: Record<Stat, number>
  skills: PcSkill[]
  weapons: Weapon[]
  /** < 1 HP: making death saves */
  deathSaves?: number
  hp: number
  maxHp: number
  armor: { head: number, body: number }
  /** armor values when fully repaired */
  armorMax?: { head: number, body: number }
  injuries?: Injury[]
  /** scene number in which First Aid was last used (once per scene) */
  patchedScene?: number
  eddies?: number
  inventory?: InventoryItem[]
  roleId?: string
  roleRank?: number
  /** current Luck pool (max = LUCK stat), refilled each session */
  luck?: number
  /** Luck set aside for the next check or attack */
  luckPrepared?: number
  /** improvement points */
  ip?: number
  humanity?: number
  cyberware?: { id: string, itemId?: string, name: string }[]
  /** rolled at creation: where they come from, who they love and hate, what they want */
  lifepath?: { label: string, text: string }[]
  /** street reputation 0-10: unlocks riskier, better-paid gigs */
  rep?: number
  /** drugs in the system: bonus to some skills during one scene ("*" = every check) */
  buffs?: { name: string, skills: string[], value: number, scene: number, crash: number }[]
  /** the date the last-chance rule was used (once a day) */
  lastChanceDate?: string
  /** flatlined: only a new character can go on */
  dead?: boolean
  killedBy?: string
  /** weapons taken when captured, returned by the "get your gear back" step */
  confiscated?: Weapon[]
  lifestyle?: { name: string, rent: number }
  notes: string
}

export interface InventoryItem {
  id: string
  /** catalog id, if it came from the item catalog */
  itemId?: string
  name: string
  kind: 'weapon' | 'armor' | 'ammo' | 'gear' | 'consumable' | 'loot' | 'explosive'
  qty: number
  equipped: boolean
}

export interface Injury {
  id: string
  name: string
  /** untreated injuries give −1 each to checks and attacks */
  treated: boolean
  sinceDate: string
}

/** Difficulty tiers → DV. You must BEAT the DV (total > DV) to succeed. */
export const DIFFICULTY_DV = { everyday: 13, difficult: 15, professional: 17, heroic: 21, incredible: 24, legendary: 29 } as const
export type Difficulty = keyof typeof DIFFICULTY_DV

export interface Settings {
  /** oracle id from the content registry used for yes/no questions */
  oracle: string
}

export interface Scene {
  no: number
  title: string
  intent: string
  complication?: string
  altered?: string
  openedAtTurn: number
  closedAtTurn?: number
  summary?: string
  locationId?: string
  /** tactical grid for this scene, drawn by the GM; positions are owned by the engine */
  map?: SceneMap
  /** rolling summary of this scene, covering turns up to digestThroughTurn */
  digest?: string
  digestThroughTurn?: number
}

export interface GameState {
  version: 1
  campaignName: string
  turn: number
  rngState: number
  /** Mythic-style tension 1..9, default 5. Our house rule, not OPSE. */
  chaos: number
  /** Remaining draw pile, top of deck = last element. */
  deck: Card[]
  scene: Scene | null
  scenes: Scene[]
  threads: Thread[]
  npcs: Npc[]
  /** In-game date, ISO-ish string, advanced by downtime later. */
  date: string
  idCounter: number
  settings: Settings
  pc: PlayerCharacter
  combat: CombatState | null
  world: World | null
  factions: Faction[]
  locations: Location[]
  /** where the player character currently is */
  locationId?: string
  /** time of day: morning, day, evening, night */
  time?: 'morning' | 'day' | 'evening' | 'night'
  /** characters who died in this campaign (the world goes on) */
  fallen?: { name: string, role: string, date: string, killedBy?: string, rep: number, turn: number }[]
  /** heat 0-10: 'cops' and faction ids */
  heat?: Record<string, number>
  /** people working with the character: hired by the day, or friends who joined */
  crew?: { npcId: string, until?: string, feePerDay?: number }[]
  /** jobs on offer from the fixers, and the date they were posted */
  gigOffers?: GigOffer[]
  gigBoardDate?: string
  /** a netrun in progress (or just finished) */
  netrun?: import('./netrun').Netrun | null
  /** an active (or just finished) stealth infiltration */
  stealth?: import('./stealth').Infiltration | null
}

// ---- Events: plain facts emitted by dispatch(), consumed by the log + LLM ----

export type GameEvent =
  | { type: 'CampaignStarted', name: string }
  | { type: 'OracleYesNo', question: string, likelihood: Likelihood, threshold: number, answerDie: number, modDie: number, answer: 'Yes' | 'No', modifier: 'but' | 'and' | null }
  | { type: 'OracleHow', question: string, die: number, result: string }
  | { type: 'FocusDrawn', table: FocusTable, card: string, domain: Domain, result: string }
  | { type: 'JokerDrawn' }
  | { type: 'DeckShuffled', reason: string }
  | { type: 'RandomEvent', action: string, actionDomain: Domain, topic: string, topicDomain: Domain }
  | { type: 'GmMove', kind: 'pacing' | 'failure', die: number, result: string }
  | { type: 'SceneOpened', no: number, title: string, intent: string, complicationDie?: number, complication: string, alteredDie: number, alteredThreshold: number, altered: string | null }
  | { type: 'SceneClosed', no: number, summary: string, chaosDelta: number, chaos: number }
  | { type: 'ChaosChanged', from: number, to: number }
  | { type: 'ThreadAdded', id: string, title: string }
  | { type: 'ThreadUpdated', id: string, status: Thread['status'], progress: number, note?: string }
  | { type: 'ThreadPlanned', id: string, title: string, steps: string[], requirement: string }
  | { type: 'ThreadStepDone', id: string, title: string, step: string, how: string, left: number }
  | { type: 'ThreadPathFailed', id: string, title: string, step: string, path: string, pathsLeft: number, canImprovise: boolean }
  | { type: 'ThreadStepFailed', id: string, title: string, step: string }
  | { type: 'ThreadSetback', id: string, title: string, step: string }
  | { type: 'ThreadDeadEnd', id: string, title: string, why: string, fallout?: string, falloutId?: string }
  | { type: 'NpcAdded', id: string, name: string, role?: string }
  | { type: 'NpcNoted', id: string, note: string }
  | { type: 'DiceRolled', expr: string, rolls: number[], total: number, label?: string }
  | { type: 'TableRolled', tableId: string, tableName: string, text: string, trace: string[], domain?: Domain, spawns: { template: string, count: number }[], reason?: string, by?: 'gm' | 'cue' | 'you' }
  | { type: 'OracleAsked', question: string, oracleId: string, oracleName: string, likelihood: string, likelihoodLabel: string, dice: string, roll: number, result: string, answer: 'yes' | 'no', complication: boolean, modifierRoll?: number, modifier?: string | null }
  | { type: 'NpcSpawned', template: string, ids: string[], names: string[], tier: string, hp: number, reason?: string }
  | { type: 'SettingsChanged', settings: Settings }
  | { type: 'PlayerActed', text: string }
  | { type: 'CheckRolled', who: string, skill: string, stat: Stat, statValue: number, skillLevel: number, penalty?: number, penaltyWhy?: string, bonus?: number, bonusFrom?: string, luck?: number, rolls: number[], d10: number, total: number, difficulty?: Difficulty, dv: number, success: boolean, margin: number, crit: 'success' | 'failure' | null, reason?: string }
  | { type: 'PcUpdated', name: string }
  | { type: 'CombatStarted', order: { id: string, name: string, initiative: number, roll: number, band: RangeBand }[] }
  | { type: 'TurnStarted', round: number, id: string, name: string }
  | { type: 'AttackRolled', attacker: string, attackerName: string, target: string, targetName: string, weapon: string, skill: string, base: number, penalty: number, rolls: number[], d10: number, total: number, defense: { kind: 'dv', dv: number, band: RangeBand, cover: boolean } | { kind: 'evade', total: number, rolls: number[] }, hit: boolean, aim: 'body' | 'head' }
  | { type: 'DamageDealt', attacker: string, target: string, targetName: string, dice: string, rolls: number[], raw: number, sp: number, halvedArmor: boolean, location: 'body' | 'head', hpLoss: number, ablated: boolean, crit: string | null, hpAfter: number, maxHp: number, state: 'fine' | 'seriously wounded' | 'mortally wounded' | 'down' }
  | { type: 'Moved', id: string, name: string, from: RangeBand, to: RangeBand }
  | { type: 'TookCover', id: string, name: string }
  | { type: 'NpcDecision', id: string, name: string, decision: string }
  | { type: 'NpcFled', id: string, name: string }
  | { type: 'DeathSave', roll: number, target: number, survived: boolean }
  | { type: 'CombatEnded', outcome: 'victory' | 'fled' | 'defeat' | 'ended' }
  | { type: 'TimeChanged', from: string, to: string, reason: string }
  | { type: 'Travelled', to: string, how: string, cost: number }
  | { type: 'ContactCalled', id: string, name: string, ask: 'info' | 'favor', result: string, threadId?: string }
  | { type: 'AllyHelped', id: string, name: string, what: string }
  | { type: 'AllyMet', id: string, name: string, where?: string }
  | { type: 'EncounterScaled', template: string, from: number, to: number, hpFactor: number, strength: number }
  | { type: 'LastChance', luckSpent: number }
  | { type: 'Flatlined', name: string, killedBy?: string }
  | { type: 'Succession', fallen: string, next: string, avengeThreadId?: string }
  | { type: 'GuardsRadioed', by: string, called: string[], what: string }
  | { type: 'ClockTicked', id: string, name: string, from: number, to: number, size: number, reason: string, known: boolean }
  | { type: 'FactionMoved', id: string, name: string, goal: string, moves: number, threadLost?: string, known: boolean }
  | { type: 'HeatChanged', who: string, name: string, from: number, to: number, reason: string }
  | { type: 'HeatTrouble', who: string, name: string, text: string }
  | { type: 'CrewJoined', id: string, name: string, until?: string, fee?: number }
  | { type: 'CrewLeft', id: string, name: string, reason: string }
  | { type: 'Reloaded', weapon: string, ammo: string, ap: boolean }
  | { type: 'OutOfAmmo', weapon: string }
  | { type: 'Autofire', weapon: string, target: string, targetName: string, total: number, dv: number, hit: boolean, multiplier: number }
  | { type: 'Suppressed', weapon: string, pinned: string[], held: string[] }
  | { type: 'GrenadeThrown', item: string, target: string, targetName: string, hit: boolean, total: number, dv: number, caught: string[] }
  | { type: 'Pinned', id: string, name: string }
  | { type: 'Dodged', id: string, name: string, total: number }
  | { type: 'TakenOut', fate: 'finished' | 'robbed' | 'captured', by: string, lost: string[], threadId?: string }
  | { type: 'GearRecovered', items: string[] }
  | { type: 'InjuryAdded', id: string, name: string }
  | { type: 'SceneSummarized', no: number, summary: string }
  | { type: 'SceneDigested', no: number, throughTurn: number }
  | { type: 'MapSet', w: number, h: number, features: number, source?: 'built' | 'saved' | 'manual', place?: string, notes?: string[] }
  | { type: 'MoneyChanged', amount: number, reason: string, balance: number }
  | { type: 'CyberInstalled', name: string, humanityLoss: number, effect: string }
  | { type: 'HumanityChanged', amount: number, humanity: number, max: number, reason: string }
  | { type: 'HumanityThreshold', state: 'stable' | 'cold' | 'edge' | 'cyberpsycho', text: string }
  | { type: 'InfiltrationStarted', objective: string, security: string, stages: number, guards: number }
  | { type: 'StealthAttempt', stage: number, stageTitle: string, approach: string, skill: string, success: boolean, margin: number, dv: number, alertBefore: number, alertAfter: number }
  | { type: 'StageCleared', stage: number, title: string, next?: string }
  | { type: 'StealthMoved', from: { x: number, y: number }, to: { x: number, y: number }, exposed: boolean }
  | { type: 'Detection', guard: string, guardName: string, success: boolean, dv: number, total: number, spotted: boolean }
  | { type: 'Takedown', target: string, targetName: string, lethal: boolean, success: boolean, fromBehind: boolean, saw: string[], heard: string[] }
  | { type: 'BodyFound', body: string, bodyName: string, by: string, byName: string }
  | { type: 'Distraction', success: boolean, drawn: string[] }
  | { type: 'GuardConvinced', guard: string, guardName: string, how: 'bluff' | 'bribe', success: boolean }
  | { type: 'AlertChanged', from: number, to: number, level: string, reason: string }
  | { type: 'InfiltrationEnded', outcome: 'done' | 'aborted' | 'loud', objective: string }
  | { type: 'LuckSpent', amount: number, on: string, left: number }
  | { type: 'LuckRefilled', luck: number }
  | { type: 'IpAwarded', amount: number, reason: string, total: number }
  | { type: 'Improved', what: string, from: number, to: number, cost: number, ipLeft: number }
  | { type: 'ItemGained', name: string, qty: number, reason: string }
  | { type: 'ItemLost', name: string, qty: number, reason: string }
  | { type: 'ItemEquipped', name: string, detail: string }
  | { type: 'DebtWarning', balance: number, reason: string }
  | { type: 'TokenMoved', id: string, name: string, from: { x: number, y: number }, to: { x: number, y: number } }
  | { type: 'WorldCreated', premise: string, factions: number, npcs: number, locations: number, threads: number }
  | { type: 'LocationEntered', id: string, name: string, firstVisit: boolean }
  | { type: 'LocationAdded', id: string, name: string }
  | { type: 'LocationNoted', id: string, name: string, note: string }
  | { type: 'SafehouseSet', id: string, name: string, safe: boolean }
  | { type: 'VendorSet', id: string, name: string, vendor: VendorType | null }
  | { type: 'NetrunStarted', target: string, security: string, floors: number }
  | { type: 'NetFloor', floor: number, of: number, node: string, kind: string }
  | { type: 'TraceChanged', from: number, to: number, reason: string }
  | { type: 'IceAttacked', ice: string, black: boolean, hit: boolean, damage: number, hpAfter: number }
  | { type: 'IceDamaged', ice: string, damage: number, hpLeft: number }
  | { type: 'NetControl', control: string, note: string }
  | { type: 'NetFile', name: string, loot: string }
  | { type: 'NetrunEnded', outcome: 'done' | 'out' | 'traced', target: string, note: string }
  | { type: 'CharacterCreated', name: string, role: string }
  | { type: 'LifepathRolled', entries: { label: string, text: string }[], people: string[], goal: string }
  | { type: 'GigsPosted', offers: { id: string, title: string, pay: number, risk: number }[] }
  | { type: 'GigAccepted', id: string, title: string, pay: number, deadline: string }
  | { type: 'GigStiffed', id: string, title: string, client: string, owed: number }
  | { type: 'RepChanged', from: number, to: number, reason: string }
  | { type: 'DrugTaken', name: string, skills: string[], value: number, habit: boolean }
  | { type: 'DrugCrash', name: string, penalty: number }
  | { type: 'CyberRemoved', name: string, refund: number }
  | { type: 'NpcMet', id: string, name: string }
  | { type: 'NpcUpdated', id: string, name: string, changes: string[] }
  | { type: 'FactionUpdated', id: string, name: string, changes: string[] }
  | { type: 'ThreadRevealed', id: string, title: string }
  | { type: 'InjuryTreated', id: string, name: string }
  | { type: 'Healed', source: 'first aid' | 'stabilized' | 'rest', amount: number, hpAfter: number, maxHp: number }
  | { type: 'Rested', days: number, from: string, to: string, hpGained: number, armorRepaired: boolean, injuriesCleared: string[] }

export type FocusTable = 'action' | 'detail' | 'topic'
