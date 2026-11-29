<script setup lang="ts">
import { PERK_LABEL, type Perk } from '~~/engine/allies'
// Reference: read every table, oracle, enemy template and item in the loaded content packs.
interface Entry { text: string, range?: number | [number, number], rank?: string, weight?: number }
interface Table { id: string, name: string, category: string, roll: string, description?: string, entries: Entry[], pack: string, use?: { when: string, triggers: string[], on: string[] } }
interface Oracle { id: string, name: string, description?: string, dice: string, pack: string, likelihoods: { id: string, label: string, outcomes: { range: [number, number], result: string }[] }[], modifier?: { dice: string, outcomes: { range: [number, number], text: string | null }[] } }
interface Npc { id: string, name: string, tier: string, description?: string, hp: number, armor: { head: number, body: number }, stats: Record<string, number>, skills: Record<string, number>, weapons: { name: string, damage: string, skill: string }[], cyberware: string[], behavior: string[], pack: string, ally?: { rate: number, minRep: number, perk: Perk, personality: string, wants?: string } }
interface Item { id: string, name: string, kind: string, price: number, description: string, availability: string, pack: string }
interface Full { packs: { id: string, name: string, attribution?: string }[], tables: Table[], oracles: Oracle[], npcs: Npc[], items: Item[], errors: string[] }

const data = ref<Full | null>(null)
const tab = ref<'tables' | 'oracles' | 'enemies' | 'items' | 'import' | 'rules'>('tables')
const route = useRoute()
onMounted(() => { const t = String(route.query.tab ?? ''); if (['tables', 'oracles', 'enemies', 'items', 'import', 'rules'].includes(t)) tab.value = t as typeof tab.value })

// ---- import your own tables (saved to the private homebrew pack; the GM can roll on them too) ----
const imp = reactive({ id: '', name: '', roll: 'd6', category: '', text: '', when: '', triggers: '' })
const impResult = ref<{ ok: boolean, errors?: string[], table?: { entries: unknown[] } } | null>(null)
async function reloadData() { data.value = await $fetch<Full>('/api/content/full') }
async function runImport(dryRun: boolean) {
  impResult.value = await $fetch('/api/content/import', { method: 'POST', body: { ...imp, category: imp.category || undefined, dryRun } })
  if (impResult.value?.ok && !dryRun) data.value = await $fetch<Full>('/api/content/full')
}
const q = ref('')
const category = ref('')
const rolls = reactive<Record<string, { text: string, trace: string[], spawns: { template: string, count: number }[], eddies: number, items: string[] } | undefined>>({})

onMounted(async () => {
  data.value = await $fetch<Full>('/api/content/full')
  if (location.hash) nextTick(() => document.querySelector(location.hash)?.scrollIntoView())
})

const match = (...xs: (string | undefined)[]) => !q.value || xs.some(x => x?.toLowerCase().includes(q.value.toLowerCase()))
const categories = computed(() => [...new Set((data.value?.tables ?? []).map(t => t.category))].sort())
const tables = computed(() => (data.value?.tables ?? [])
  .filter(t => (!category.value || t.category === category.value) && match(t.name, t.id, t.category, ...t.entries.map(e => e.text)))
  .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)))
const npcs = computed(() => (data.value?.npcs ?? []).filter(n => match(n.name, n.tier, n.description, n.ally?.perk)))
const people = ref<'allies' | 'enemies'>('allies')
const shownPeople = computed(() => npcs.value.filter(n => (people.value === 'allies') === !!n.ally))
const items = computed(() => (data.value?.items ?? []).filter(i => match(i.name, i.kind, i.description)).sort((a, b) => a.kind.localeCompare(b.kind) || a.price - b.price))
/** Tables that roll this one inside their entries ({{table:id}}). */
const partOf = (id: string) => (data.value?.tables ?? []).filter(t => t.entries.some(e => e.text.includes(`{{table:${id}}}`)))
const tableName = (id: string) => data.value?.tables.find(t => t.id === id)?.name ?? id
const npcName = (id: string) => data.value?.npcs.find(n => n.id === id)?.name ?? id
const itemName = (id: string) => data.value?.items.find(i => i.id === id)?.name ?? id

/** Split an entry's text into plain text and {{ref}} chips. */
function parts(text: string) {
  const out: { kind: 'text' | 'table' | 'spawn' | 'roll' | 'eb' | 'item', value: string, extra?: string }[] = []
  let last = 0
  for (const m of text.matchAll(/\{\{(table|spawn|roll|eb|item):([^}]+)\}\}/g)) {
    if (m.index! > last) out.push({ kind: 'text', value: text.slice(last, m.index) })
    const [id, extra] = m[2]!.trim().split(/\s+x/)
    out.push({ kind: m[1] as 'table', value: id!, extra })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ kind: 'text', value: text.slice(last) })
  return out
}
const label = (e: Entry) => e.rank ?? (e.weight !== undefined ? `w${e.weight}` : Array.isArray(e.range) ? (e.range[0] === e.range[1] ? `${e.range[0]}` : `${e.range[0]}–${e.range[1]}`) : `${e.range}`)
const rollLabel = (t: Table) => (t.roll === 'card' ? 'card (2–A)' : t.roll === 'weighted' ? 'weighted' : t.roll)

/** Trace lines contain the raw entry text; show {{table:x}} as the table's name. */
const prettyTrace = (line: string) => line
  .replace(/\{\{table:([^}]+)\}\}/g, (_, id: string) => `[${tableName(id.trim())}]`)
  .replace(/\{\{spawn:([^}\s]+)[^}]*\}\}/g, (_, id: string) => `[spawn ${npcName(id)}]`)
  .replace(/\{\{item:([^}]+)\}\}/g, (_, id: string) => `[${itemName(id.trim())}]`)
  .replace(/\{\{(roll|eb):([^}]+)\}\}/g, (_, k: string, v: string) => `[${v.trim()}${k === 'eb' ? ' eb' : ''}]`)

async function example(t: Table) {
  rolls[t.id] = await $fetch(`/api/content/roll`, { method: 'POST', body: { tableId: t.id } })
}
function jump(id: string) {
  tab.value = 'tables'; category.value = ''; q.value = ''
  nextTick(() => { document.getElementById(`t-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); history.replaceState(null, '', `#t-${id}`) })
}
</script>

<template>
  <div class="ref">
    <header class="top">
      <h1><span class="neon">NIGHT CITY</span> SOLO · compendium</h1>
      <AppNav />
      <nav class="row tabs">
        <button v-for="t in ['tables', 'oracles', 'enemies', 'items', 'import', 'rules'] as const" :key="t" :class="{ on: tab === t }" @click="tab = t">{{ t === 'enemies' ? 'people' : t }}</button>
      </nav>
      <input v-model="q" placeholder="search names and entries…" style="width: min(320px, 40vw)">
    </header>

    <div v-if="!data" class="dim empty">loading…</div>
    <main v-else class="body">
      <aside v-if="tab === 'tables'" class="side">
        <button :class="{ on: !category }" @click="category = ''">all <span class="dim">{{ data.tables.length }}</span></button>
        <button v-for="c in categories" :key="c" :class="{ on: category === c }" @click="category = c">{{ c }} <span class="dim">{{ data.tables.filter(t => t.category === c).length }}</span></button>
        <p class="dim small credit">{{ data.packs.map(p => p.attribution).filter(Boolean).join(' · ') }}</p>
      </aside>

      <!-- tables -->
      <section v-if="tab === 'tables'" class="list">
        <article v-for="t in tables" :id="`t-${t.id}`" :key="t.id" class="panel tbl">
          <header class="line">
            <div><b>{{ t.name }}</b> <span class="dim small">{{ t.category }} · {{ rollLabel(t) }} · {{ t.id }}</span></div>
            <button class="mini" title="an example result (nothing is saved)" @click="example(t)">example roll</button>
          </header>
          <p v-if="t.description" class="dim small">{{ t.description }}</p>
          <p v-if="t.use" class="small usewhen">🎲 {{ t.use.on.includes('scene-open') || t.use.on.includes('joker') ? 'Rolled' : 'The GM rolls it' }} when: {{ t.use.when }}<span v-if="t.use.triggers.length" class="dim"> · your words: {{ t.use.triggers.map(x => `“${x}”`).join(', ') }}</span><span v-if="t.use.on.includes('arrive')" class="dim"> · and on a first visit to a place</span><span v-if="t.use.on.includes('scene-open')" class="dim"> · the engine rolls it every time a scene opens</span><span v-if="t.use.on.includes('joker')" class="dim"> · the engine rolls it when a joker comes up in the deck</span></p>
          <p v-else-if="partOf(t.id).length" class="small usewhen sub">🎲 Rolled as part of <template v-for="(p, i) in partOf(t.id)" :key="p.id"><a class="chip link" :href="`#t-${p.id}`" @click.prevent="jump(p.id)">▸ {{ p.name }}</a><span v-if="i < partOf(t.id).length - 1">, </span></template> (not on its own)</p>
          <p v-else class="small dim">Only rolled when you roll it yourself (or by the systems that use it, like character creation).</p>
          <table class="entries">
            <tbody>
            <tr v-for="(e, i) in t.entries" :key="i">
              <td class="rng">{{ label(e) }}</td>
              <td>
                <template v-for="(p, j) in parts(e.text)" :key="j">
                  <span v-if="p.kind === 'text'">{{ p.value }}</span>
                  <a v-else-if="p.kind === 'table'" class="chip link" :href="`#t-${p.value}`" @click.prevent="jump(p.value)">▸ {{ tableName(p.value) }}</a>
                  <span v-else-if="p.kind === 'spawn'" class="chip danger">spawn {{ npcName(p.value) }}{{ p.extra ? ` ×${p.extra}` : '' }}</span>
                  <span v-else-if="p.kind === 'roll'" class="chip">{{ p.value }}</span>
                  <span v-else-if="p.kind === 'eb'" class="chip money">{{ p.value }} eb</span>
                  <span v-else-if="p.kind === 'item'" class="chip item">{{ itemName(p.value) }}</span>
                </template>
              </td>
            </tr>
          </tbody>
          </table>
          <div v-if="rolls[t.id]" class="result">
            <div><span class="dim small">example:</span> {{ rolls[t.id]!.text }}</div>
            <div class="dim small">{{ rolls[t.id]!.trace.map(prettyTrace).join(' · ') }}</div>
          </div>
        </article>
        <p v-if="!tables.length" class="dim">Nothing matches.</p>
      </section>

      <!-- oracles -->
      <section v-else-if="tab === 'oracles'" class="list wide">
        <article v-for="o in data.oracles" :key="o.id" class="panel tbl">
          <header><b>{{ o.name }}</b> <span class="dim small">{{ o.dice }} · {{ o.pack }}</span></header>
          <p v-if="o.description" class="dim small">{{ o.description }}</p>
          <table class="entries grid">
            <tbody>
            <tr v-for="l in o.likelihoods" :key="l.id">
              <td class="rng">{{ l.label }}</td>
              <td><span v-for="(oc, i) in l.outcomes" :key="i" class="oc" :class="oc.result.toLowerCase().startsWith('yes') ? 'yes' : 'no'">{{ oc.range[0] === oc.range[1] ? oc.range[0] : `${oc.range[0]}–${oc.range[1]}` }} {{ oc.result }}</span></td>
            </tr>
          </tbody>
          </table>
          <div v-if="o.modifier" class="small dim">modifier {{ o.modifier.dice }}: {{ o.modifier.outcomes.filter(x => x.text).map(x => `${x.range[0]}–${x.range[1]} ${x.text}`).join(' · ') }}</div>
        </article>
      </section>

      <!-- enemies -->
      <section v-else-if="tab === 'enemies'" class="list wide">
        <nav class="row">
          <button :class="{ on: people === 'allies' }" @click="people = 'allies'">Allies <span class="dim">{{ npcs.filter(n => n.ally).length }}</span></button>
          <button :class="{ on: people === 'enemies' }" @click="people = 'enemies'">Enemies <span class="dim">{{ npcs.filter(n => !n.ally).length }}</span></button>
          <span class="dim small">{{ people === 'allies' ? 'People who can join your crew (Crew panel in the game). Rates are per day; some want rep, some want more than money.' : 'Enemy templates the GM spawns. Fight templates for story NPCs are at the bottom.' }}</span>
        </nav>
        <div class="cards">
        <article v-for="n in shownPeople" :key="n.id" class="panel tbl">
          <header class="line"><b>{{ n.name }}</b><span class="tier" :class="n.tier">{{ n.tier }}</span></header>
          <div v-if="n.ally" class="small allyinfo">
            <span class="perk">{{ n.ally.perk }}</span> {{ PERK_LABEL[n.ally.perk] }}
            <div>{{ n.ally.rate ? `${n.ally.rate}eb/day` : 'won\'t work for money: meet them, win them over' }}{{ n.ally.minRep ? ` · needs street rep ${n.ally.minRep}` : '' }}</div>
            <div class="dim">{{ n.ally.personality }}{{ n.ally.wants ? ` · wants ${n.ally.wants}` : '' }}</div>
          </div>
          <p class="dim small">{{ n.description }}</p>
          <div class="small">HP <b>{{ n.hp }}</b> · SP {{ n.armor.head }}/{{ n.armor.body }}</div>
          <div class="statrow small"><span v-for="(v, k) in n.stats" :key="k">{{ k }} <b>{{ v }}</b></span></div>
          <div class="small"><span class="dim">Skills:</span> {{ Object.entries(n.skills).map(([k, v]) => `${k} ${v}`).join(', ') }}</div>
          <div class="small"><span class="dim">Weapons:</span> {{ n.weapons.map(w => `${w.name} ${w.damage}`).join(', ') }}</div>
          <div v-if="n.cyberware.length" class="small"><span class="dim">Chrome:</span> {{ n.cyberware.join(', ') }}</div>
          <div v-if="n.behavior.length" class="small dim">{{ n.behavior.join(' · ').replaceAll('_', ' ') }}</div>
        </article>
        </div>
      </section>

      <!-- rules -->
      <section v-else-if="tab === 'rules'" class="list wide"><RulesEditor /></section>

      <!-- import -->
      <section v-else-if="tab === 'import'" class="list wide">
        <div class="panel stack importer">
          <h2 style="margin: 0">Import a table</h2>
          <p class="dim small">Paste one entry per line, starting with a number or range: <code>1-3 Something happens</code>. It's saved to your private <b>homebrew</b> pack (never committed), shows up here, and the GM can roll on it during play.</p>
          <div class="row">
            <input v-model="imp.name" placeholder="name, e.g. Bars in Watson" style="flex: 1">
            <input v-model="imp.id" placeholder="id, e.g. my.bars" style="width: 180px">
            <input v-model="imp.category" placeholder="category" style="width: 140px">
            <select v-model="imp.roll"><option v-for="d in ['d6', '2d6', 'd10', '2d10', 'd20', 'd100']" :key="d">{{ d }}</option></select>
          </div>
          <textarea v-model="imp.text" rows="10" placeholder="1-2 A quiet night&#10;3-5 Something's off&#10;6 Gunfire" />
          <div class="row">
            <input v-model="imp.when" placeholder="use when… (for the GM), e.g. 'drinking in a Watson bar'" style="flex: 2">
            <input v-model="imp.triggers" placeholder="trigger words, comma separated: bar, drink, bartender" style="flex: 1.5">
          </div>
          <p class="dim small" style="margin: 0">With a "use when", the GM rolls this table when it fits, and the trigger words in what you type roll it automatically.</p>
          <div class="row">
            <button @click="runImport(true)">Check</button>
            <button class="primary" @click="runImport(false)">Save</button>
            <span v-if="impResult?.ok" class="ok small">✓ {{ impResult.table?.entries.length }} entries OK</span>
            <span v-for="e in impResult?.errors ?? []" :key="e" class="bad small">✗ {{ e }}</span>
          </div>
        </div>
        <EnemyImporter @saved="reloadData" />
      </section>

      <!-- items -->
      <section v-else class="list wide">
        <table class="panel entries items">
          <tbody>
          <tr><th>item</th><th>kind</th><th>price</th><th>where</th><th>what it does</th></tr>
          <tr v-for="i in items" :key="i.id"><td><b>{{ i.name }}</b></td><td class="dim">{{ i.kind }}</td><td>{{ i.price }}eb</td><td class="dim">{{ i.availability }}</td><td class="small">{{ i.description }}</td></tr>
        </tbody>
        </table>
      </section>
    </main>
    <AppFooter />
  </div>
</template>

<style scoped>
.ref { min-height: 100vh; display: flex; flex-direction: column; }
.top { display: flex; align-items: center; gap: 16px; padding: 10px 16px; border-bottom: 1px solid var(--line); flex-wrap: wrap; position: sticky; top: 0; background: var(--bg); z-index: 5; }
.top h1 { font-size: 16px; margin-right: auto; }
.neon { color: var(--accent); }
.tabs button { text-transform: capitalize; }
.tabs button.on, .side button.on { border-color: var(--accent); color: var(--accent); }
.body { display: grid; grid-template-columns: 200px 1fr; gap: 12px; padding: 12px; align-items: start; }
.side { display: flex; flex-direction: column; gap: 4px; position: sticky; top: 64px; }
.side button { text-align: left; display: flex; justify-content: space-between; padding: 4px 8px; }
.credit { margin-top: 12px; line-height: 1.4; }
.list { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.list.wide, .list.cards { grid-column: 1 / -1; }
.list.cards, .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 10px; }
.list.wide nav button.on { border-color: var(--accent); color: var(--accent); }
.allyinfo { border-left: 2px solid var(--success); padding-left: 6px; }
.perk { color: var(--success); text-transform: uppercase; font-size: 10px; letter-spacing: .05em; }
.tbl { display: flex; flex-direction: column; gap: 6px; scroll-margin-top: 70px; }
.line { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.entries { border-collapse: collapse; width: 100%; font-size: 13px; }
.entries td, .entries th { padding: 3px 8px; border-bottom: 1px solid #ffffff08; vertical-align: top; text-align: left; }
.entries th { color: var(--dim); font-weight: 400; font-size: 12px; }
.rng { color: var(--info); white-space: nowrap; width: 1%; font-weight: 600; }
.chip { display: inline-block; padding: 0 6px; margin: 0 2px; border-radius: 3px; border: 1px solid var(--line); font-size: 12px; color: var(--dim); }
.chip.link { color: var(--info); border-color: color-mix(in srgb, var(--info) 40%, var(--line)); text-decoration: none; cursor: pointer; }
.chip.danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 40%, var(--line)); }
.chip.money { color: var(--success); }
.chip.item { color: var(--warn); }
.result { border-left: 3px solid var(--accent); padding: 4px 8px; background: var(--panel-2); }
.oc { display: inline-block; margin: 2px 6px 2px 0; padding: 1px 6px; border-radius: 3px; font-size: 12px; }
.oc.yes { background: color-mix(in srgb, var(--success) 15%, transparent); }
.oc.no { background: color-mix(in srgb, var(--danger) 15%, transparent); }
.tier { font-size: 10px; text-transform: uppercase; padding: 0 5px; border: 1px solid var(--line); border-radius: 3px; color: var(--dim); }
.tier.lieutenant { color: var(--info); border-color: var(--info); } .tier.miniboss { color: var(--accent); border-color: var(--accent); } .tier.boss { color: var(--danger); border-color: var(--danger); }
.statrow { display: flex; flex-wrap: wrap; gap: 2px 10px; }
.mini { padding: 1px 8px; font-size: 12px; }
.importer code { color: var(--info); }
.usewhen { color: var(--warn); margin: 0; }
.usewhen.sub { color: var(--dim); }
.ok { color: var(--success); } .bad { color: var(--danger); }
.empty { padding: 40px; text-align: center; }
@media (max-width: 800px) { .body { grid-template-columns: 1fr; } .side { position: static; flex-direction: row; flex-wrap: wrap; } }
</style>
