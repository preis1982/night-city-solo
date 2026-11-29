import { roll } from '../dice'
import type { Rng } from '../rng'
import type { Card, Domain } from '../types'
import type { ContentRegistry } from './registry'
import { isCardTable, isDiceTable, isWeightedTable, type Oracle, type Table } from './schema'

type DrawnCard = Exclude<Card, { joker: true }>

export interface RollDeps {
  rng: Rng
  content: ContentRegistry
  /** provided by the engine so card tables share the campaign deck (jokers etc.) */
  drawCard: () => DrawnCard
  suitDomain: (c: DrawnCard) => Domain
}

export interface SpawnSuggestion { template: string, count: number, countExpr?: string }

export interface TableResult {
  tableId: string
  tableName: string
  text: string
  /** human-readable trace of every roll made, including nested tables */
  trace: string[]
  domain?: Domain
  tags: string[]
  spawns: SpawnSuggestion[]
  /** loot: money and items this result hands over (applied by the engine) */
  eddies: number
  items: string[]
}

const MAX_DEPTH = 6

export function rollTable(deps: RollDeps, tableId: string, depth = 0): TableResult {
  const table = deps.content.table(tableId)
  if (!table) throw new Error(`Unknown table "${tableId}"`)
  if (depth > MAX_DEPTH) throw new Error(`Table nesting too deep at "${tableId}"`)

  const trace: string[] = []
  const { entry, label, domain } = pick(deps, table)
  trace.push(`${table.name}: ${label} → ${entry.text}`)

  const spawns: SpawnSuggestion[] = []
  const tags = [...entry.tags]
  let eddies = 0
  const items: string[] = []
  const text = entry.text.replace(/\{\{(table|roll|spawn|eb|item):([^}]+)\}\}/g, (_, kind: string, arg: string) => {
    arg = arg.trim()
    if (kind === 'eb') {
      // "2d6x10" → roll 2d6, multiply by 10
      const [expr, mult] = arg.split('x')
      const r = roll(deps.rng, expr!)
      const amount = r.total * Number(mult ?? 1)
      trace.push(`  ${arg} → ${amount}eb`)
      eddies += amount
      return `${amount}eb`
    }
    if (kind === 'item') {
      items.push(arg)
      return deps.content.item(arg)?.name ?? arg
    }
    if (kind === 'roll') {
      const r = roll(deps.rng, arg)
      trace.push(`  ${arg} → ${r.total}`)
      return String(r.total)
    }
    if (kind === 'table') {
      const sub = rollTable(deps, arg, depth + 1)
      trace.push(...sub.trace.map(t => `  ${t}`))
      spawns.push(...sub.spawns)
      tags.push(...sub.tags)
      eddies += sub.eddies
      items.push(...sub.items)
      return sub.text
    }
    // spawn:template [xN | x2d6+1]
    const [template, countRaw] = arg.split(/\s+x/)
    let count = 1
    if (countRaw) {
      count = /^\d+$/.test(countRaw) ? Number(countRaw) : roll(deps.rng, countRaw).total
      if (!/^\d+$/.test(countRaw)) trace.push(`  ${countRaw} → ${count}`)
    }
    const name = deps.content.npc(template!)?.name ?? template!
    spawns.push({ template: template!, count, countExpr: countRaw })
    return count > 1 ? `${count}× ${name}` : name
  })

  return { tableId, tableName: table.name, text, trace, domain, tags, spawns, eddies, items }
}

function pick(deps: RollDeps, table: Table) {
  if (isCardTable(table)) {
    const card = deps.drawCard()
    const rank = String(card.rank)
    const entry = table.entries.find(e => e.rank === rank)!
    const sym = { clubs: '♣', diamonds: '♦', spades: '♠', hearts: '♥' }[card.suit]
    return { entry, label: `${rank === '10' ? 'T' : rank}${sym}`, domain: deps.suitDomain(card) }
  }
  if (isWeightedTable(table)) {
    const total = table.entries.reduce((a, e) => a + e.weight, 0)
    let x = deps.rng.next() * total
    const entry = table.entries.find(e => (x -= e.weight) < 0) ?? table.entries.at(-1)!
    return { entry, label: 'weighted', domain: undefined }
  }
  if (!isDiceTable(table)) throw new Error('unreachable')
  const r = roll(deps.rng, table.roll)
  const entry = table.entries.find((e) => {
    const [lo, hi] = Array.isArray(e.range) ? e.range : [e.range, e.range]
    return r.total >= lo && r.total <= hi
  })
  if (!entry) throw new Error(`Table "${table.id}" has no entry for ${table.roll}=${r.total}`)
  return { entry, label: `${table.roll}=${r.total}`, domain: undefined }
}

export interface OracleResult {
  oracleId: string
  oracleName: string
  likelihood: string
  likelihoodLabel: string
  dice: string
  roll: number
  result: string
  answer: 'yes' | 'no'
  complication: boolean
  modifierRoll?: number
  modifier?: string | null
}

export function askOracle(rng: Rng, oracle: Oracle, likelihoodId: string): OracleResult {
  const lk = oracle.likelihoods.find(l => l.id === likelihoodId)
  if (!lk) throw new Error(`Oracle "${oracle.id}" has no likelihood "${likelihoodId}"`)
  const r = roll(rng, oracle.dice).total
  const o = lk.outcomes.find(x => r >= x.range[0] && r <= x.range[1])
  if (!o) throw new Error(`Oracle "${oracle.id}/${lk.id}" has no outcome for ${r}`)
  const res: OracleResult = {
    oracleId: oracle.id, oracleName: oracle.name, likelihood: lk.id, likelihoodLabel: lk.label,
    dice: oracle.dice, roll: r, result: o.result, answer: o.answer, complication: o.complication,
  }
  if (oracle.modifier) {
    const m = roll(rng, oracle.modifier.dice).total
    res.modifierRoll = m
    res.modifier = oracle.modifier.outcomes.find(x => m >= x.range[0] && m <= x.range[1])?.text ?? null
  }
  return res
}

/** Validate that every table/oracle covers its whole dice range with no gaps or overlaps. */
export function coverageErrors(content: ContentRegistry): string[] {
  const errs: string[] = []
  const span = (expr: string) => {
    const [, n, s] = /^(\d*)d(\d+)$/.exec(expr)!
    const count = Number(n || 1)
    return [count, count * Number(s)] as const
  }
  const check = (where: string, expr: string, ranges: [number, number][]) => {
    const [lo, hi] = span(expr)
    for (let v = lo; v <= hi; v++) {
      const hits = ranges.filter(([a, b]) => v >= a && v <= b).length
      if (hits !== 1) { errs.push(`${where}: value ${v} matched ${hits} entries`); return }
    }
  }
  for (const { item: t } of content.tables.values()) {
    if (!isDiceTable(t)) continue
    check(`table ${t.id}`, t.roll, t.entries.map(e => (Array.isArray(e.range) ? e.range : [e.range, e.range]) as [number, number]))
  }
  for (const { item: o } of content.oracles.values()) {
    for (const l of o.likelihoods) check(`oracle ${o.id}/${l.id}`, o.dice, l.outcomes.map(x => x.range))
    if (o.modifier) check(`oracle ${o.id} modifier`, o.modifier.dice, o.modifier.outcomes.map(x => x.range))
  }
  return errs
}
