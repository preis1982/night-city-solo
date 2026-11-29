// Deterministic intents the small model keeps missing: buying from the catalog and using items from the bag.
// Pure: given the player's text, the state and the content, return the exact actions.
import type { ContentRegistry } from './content/registry'
import type { Action } from './dispatch'
import type { GameState } from './types'

const BUY = /\b(buy|buys|buying|bought|purchase|purchases|purchasing|order|orders|pay for|pick up a|get myself)\b/i
const USE = /\b(use|uses|using|crack(s|ed)? open|pop(s|ped)?|inject(s|ed)?|apply|applies|slap(s|ped)?|jam(s|med)?|take|takes|swallow(s|ed)?|down(s|ed)? a)\b/i
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, couple: 2, pair: 2, few: 3 }
const GENERIC = new Set(['box', 'set', 'the', 'of', 'and', 'kit'])

export const hasBuyIntent = (text: string) => BUY.test(text)

/** Words of an item name worth matching; the last real word is the "head" noun (stim, kit, pistol). */
function nameWords(name: string) {
  const words = name.toLowerCase().replace(/\(.*?\)/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 1)
  return { words, head: words[words.length - 1] ?? '' }
}

const mentions = (text: string, word: string) => new RegExp(`\\b${word}(s|es)?\\b`, 'i').test(text)

/** Best-matching item name in the text: the head noun must appear; more matching words win; ties are ambiguous. */
function bestMatch<T>(text: string, list: T[], name: (t: T) => string): T | undefined {
  const scored = list.map((t) => {
    const { words, head } = nameWords(name(t))
    if (!head || !mentions(text, head)) return { t, score: 0 }
    const extra = words.filter(w => w !== head && !GENERIC.has(w) && mentions(text, w)).length
    return { t, score: 1 + extra * 2 + (GENERIC.has(head) ? 0 : 1) }
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score)
  if (!scored.length) return undefined
  if (scored[1] && scored[1].score === scored[0]!.score) return undefined // ambiguous: leave it to the GM
  return scored[0]!.t
}

function quantity(text: string, itemHead: string): number {
  const m = new RegExp(`\\b(\\d+|${Object.keys(NUMBERS).join('|')})\\b(?:\\s+\\w+){0,3}\\s+${itemHead}`, 'i').exec(text)
  if (!m) return 1
  const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : NUMBERS[m[1]!.toLowerCase()] ?? 1
  return Math.max(1, Math.min(10, n))
}

export function inventoryIntents(text: string, s: GameState, content: ContentRegistry): Action[] {
  const out: Action[] = []
  if (BUY.test(text) && !s.combat) {
    const catalog = [...content.items.values()].map(x => x.item).filter(i => i.kind !== 'loot')
    const item = bestMatch(text, catalog, i => i.name)
    if (item) out.push({ type: 'item.buy', itemId: item.id, qty: quantity(text, nameWords(item.name).head) })
  }
  else if (USE.test(text)) {
    const bag = (s.pc.inventory ?? []).filter(i => i.kind === 'consumable' && i.qty > 0)
    const item = bestMatch(text, bag, i => i.name)
    if (item) out.push({ type: 'item.use', invId: item.id })
  }
  return out
}

// ---- tactical stealth verbs (the 9B planner confused "wait" with "creep forward") ----
const WAIT = /\b(wait|waits|waiting|hold (still|my position|position)|stay (still|put|hidden|low)|freeze|don'?t move|keep still|bide)\b/i
const DISTRACT = /\b(throw|throws|toss|tosses|lob|make a noise|making a noise|distract|draw (them|him|her|the guards?) (away|off))\b/i
const STEP = /\b(creep|creeps|sneak|sneaks|inch|edge|move (closer|forward|up)|advance|slip (forward|closer)|crawl)\b/i
const TAKEDOWN = /\b(choke|chokes|strangle|knock (him|her|them)? ?out|take (him|her|them)? ?down|takedown|grab (him|her|the guard)|subdue|kill|stab|slit|snap (his|her) neck)\b/i
const LETHAL = /\b(kill|stab|slit|snap|knife|blade|murder)\b/i

export function stealthIntents(text: string, s: GameState): Action[] {
  const inf = s.stealth
  const map = s.scene?.map
  if (!inf || inf.status !== 'active' || !inf.tactical || !map?.tokens.pc || s.combat) return []
  const pc = map.tokens.pc
  if (TAKEDOWN.test(text)) {
    const adjacent = inf.guardIds.filter(id => s.npcs.find(n => n.id === id)?.status === 'active' && map.tokens[id] && Math.max(Math.abs(map.tokens[id]!.x - pc.x), Math.abs(map.tokens[id]!.y - pc.y)) <= 1)
    if (adjacent.length) return [{ type: 'stealth.takedown', target: adjacent[0]!, lethal: LETHAL.test(text) }]
  }
  if (DISTRACT.test(text)) return [{ type: 'stealth.distract' }]
  if (WAIT.test(text)) return [{ type: 'stealth.wait' }]
  if (STEP.test(text)) return [{ type: 'stealth.advance' }]
  return []
}

const WORK = /\b(any (work|jobs?|gigs?)|look(ing)? for (work|a job|jobs|gigs?)|check(ing)? (in )?with (my |the |a )?fixers?|gig board|need (a job|work|cash|money)|find (me )?(some )?work|what jobs)\b/i

/** "Got any work?" opens the fixers' gig board (once a day), instead of a random table roll. */
export function workIntent(text: string, state: GameState): Action[] {
  if (!WORK.test(text) || state.combat || state.stealth?.status === 'active') return []
  if (state.gigBoardDate === state.date && (state.gigOffers ?? []).length) return []
  return [{ type: 'gig.board' }]
}

const STOP = new Set(['the', 'and', 'with', 'into', 'from', 'your', 'their', 'them', 'they', 'that', 'this', 'then', 'past', 'onto', 'over', 'have', 'will', 'just', 'some', 'what', 'when', 'where', 'while', 'about', 'there'])
const words = (t: string) => new Set((t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(w => !STOP.has(w)).map(w => w.replace(/(ing|ed|es|s)$/, '')))

/**
 * Does the player's text clearly describe one of the listed ways through a thread's current step?
 * ("I sneak through the maintenance tunnels…" ≈ "Sneak through maintenance tunnels and disable motion sensors")
 * Returns the best match when at least half of the way's key words (and 2+) appear in what they wrote.
 */
export function pathIntent(text: string, state: GameState): Action | null {
  const said = words(text)
  let best: { score: number, action: Action } | null = null
  for (const t of state.threads) {
    if (t.status !== 'open' || t.known === false) continue
    const st = t.steps?.find(x => x.status === 'open')
    if (!st) continue
    for (const p of st.paths) {
      if (p.status !== 'open' || p.kind === 'go') continue
      const w = words(p.text)
      if (!w.size) continue
      const shared = [...w].filter(x => said.has(x)).length
      const score = shared / w.size
      if (shared >= 2 && (score >= 0.5 || shared >= 4) && (!best || score > best.score)) best = { score, action: { type: 'thread.attempt', id: t.id, stepId: st.id, pathId: p.id } }
    }
  }
  return best?.action ?? null
}

/**
 * Tables the player's words clearly call for (each table lists its trigger phrases).
 * "I go through his pockets" → the pockets table. Longest matching phrase wins; at most one per turn.
 */
export function tableIntents(text: string, state: GameState, content: ContentRegistry): Action[] {
  if (state.combat || state.netrun?.status === 'active') return []
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ')} `
  let best: { len: number, id: string, phrase: string, when: string } | null = null
  for (const { item } of content.tables.values()) {
    for (const phrase of item.use?.triggers ?? []) {
      const p = ` ${phrase.toLowerCase()} `.replace(/ +/g, ' ')
      if (t.includes(p.trim().length ? ` ${phrase.toLowerCase()}` : '\u0000') && (!best || phrase.length > best.len)) best = { len: phrase.length, id: item.id, phrase, when: item.use!.when }
    }
  }
  return best ? [{ type: 'table.roll', tableId: best.id, reason: `"${best.phrase}": ${best.when}`, by: 'cue' }] : []
}

/** Tables the engine rolls on situations, e.g. the first visit to a place ("on: arrive"). */
export function situationTables(content: ContentRegistry, situation: 'arrive', why: string): Action[] {
  const t = [...content.tables.values()].map(x => x.item).find(x => x.use?.on.includes(situation))
  return t ? [{ type: 'table.roll', tableId: t.id, reason: why, by: 'cue' }] : []
}
