import { ZodError } from 'zod'
import { checkFormulas, DEFAULT_RULES, mergeRules, RulesSchema, type Rules } from '../rules'
import {
  ContentFileSchema, GigTemplateSchema, ItemSchema, NpcTemplateSchema, OracleSchema, PackSchema, TableSchema,
  type GigTemplate, type Item, type NpcTemplate, type Oracle, type Pack, type Table,
} from './schema'

export interface Sourced<T> { item: T, pack: string }

/** Read-only, in-memory index of all loaded content. Pure: no I/O. */
export class ContentRegistry {
  packs = new Map<string, Pack>()
  tables = new Map<string, Sourced<Table>>()
  oracles = new Map<string, Sourced<Oracle>>()
  npcs = new Map<string, Sourced<NpcTemplate>>()
  items = new Map<string, Sourced<Item>>()
  gigs = new Map<string, Sourced<GigTemplate>>()
  private ruleLayers: { pack: string, raw: unknown }[] = []
  private resolved: Rules | null = null
  errors: string[] = []

  addPack(raw: unknown, where: string): Pack | null {
    const r = PackSchema.safeParse(raw)
    if (!r.success) { this.errors.push(`${where}: ${fmt(r.error)}`); return null }
    this.packs.set(r.data.id, r.data)
    return r.data
  }

  /** Add the parsed contents of one YAML file belonging to `pack`. */
  addFile(pack: Pack, raw: unknown, where: string) {
    const file = ContentFileSchema.safeParse(raw)
    if (!file.success) { this.errors.push(`${where}: ${fmt(file.error)}`); return }
    const put = <T extends { id: string }>(map: Map<string, Sourced<T>>, schema: { safeParse: (x: unknown) => any }, list: unknown[] | undefined, kind: string) => {
      list?.forEach((x, i) => {
        const r = schema.safeParse(x)
        if (!r.success) { this.errors.push(`${where} ${kind}[${i}]${(x as any)?.id ? ` (${(x as any).id})` : ''}: ${fmt(r.error)}`); return }
        const item = r.data as T
        const existing = map.get(item.id)
        if (existing && (this.packs.get(existing.pack)?.priority ?? 0) > pack.priority) return
        map.set(item.id, { item, pack: pack.id })
      })
    }
    put(this.tables, TableSchema, file.data.tables, 'tables')
    put(this.oracles, OracleSchema, file.data.oracles, 'oracles')
    put(this.npcs, NpcTemplateSchema, file.data.npcs, 'npcs')
    put(this.items, ItemSchema, file.data.items, 'items')
    put(this.gigs, GigTemplateSchema, file.data.gigs, 'gigs')
    if (file.data.rules) { this.ruleLayers.push({ pack: pack.id, raw: file.data.rules }); this.resolved = null }
  }

  table(id: string) { return this.tables.get(id)?.item }
  oracle(id: string) { return this.oracles.get(id)?.item }
  npc(id: string) { return this.npcs.get(id)?.item }
  item(id: string) { return this.items.get(id)?.item }
  gig(id: string) { return this.gigs.get(id)?.item }

  /** The rules in force: house defaults, then each pack's overrides by priority (higher wins). */
  get rules(): Rules {
    if (this.resolved) return this.resolved
    const layers = [...this.ruleLayers].sort((a, b) => (this.packs.get(a.pack)?.priority ?? 0) - (this.packs.get(b.pack)?.priority ?? 0)).map(l => l.raw)
    const r = RulesSchema.safeParse(mergeRules({}, ...layers))
    if (!r.success) { this.errors.push(`rules: ${fmt(r.error)}`); this.resolved = DEFAULT_RULES }
    else {
      const bad = checkFormulas(r.data)
      if (bad.length) { this.errors.push(...bad.map(b => `rules ${b}`)); this.resolved = DEFAULT_RULES }
      else this.resolved = r.data
    }
    return this.resolved
  }
  /** Which packs changed the rules (for the UI). */
  get ruleSources() { return this.ruleLayers.map(l => l.pack) }

  /** Validate cross references ({{table:x}}, {{spawn:y}}) once everything is loaded. */
  checkRefs() {
    for (const [id, { item }] of this.tables) {
      for (const e of item.entries) {
        for (const m of e.text.matchAll(/\{\{(table|spawn|item):([a-z0-9._-]+)/g)) {
          const ok = m[1] === 'table' ? this.tables.has(m[2]!) : m[1] === 'item' ? this.items.has(m[2]!) : this.npcs.has(m[2]!)
          if (!ok) this.errors.push(`table ${id}: unknown ${m[1]} "${m[2]}"`)
        }
      }
    }
    return this.errors
  }

  summary() {
    return {
      packs: [...this.packs.values()],
      tables: [...this.tables.values()].map(({ item, pack }) => ({ id: item.id, name: item.name, category: item.category, roll: item.roll, pack })),
      oracles: [...this.oracles.values()].map(({ item, pack }) => ({ id: item.id, name: item.name, likelihoods: item.likelihoods.map(l => ({ id: l.id, label: l.label })), pack })),
      npcs: [...this.npcs.values()].map(({ item, pack }) => ({ ...item, pack })),
      items: [...this.items.values()].map(({ item, pack }) => ({ ...item, pack })),
      errors: this.errors,
    }
  }
}

const fmt = (e: ZodError) => e.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
