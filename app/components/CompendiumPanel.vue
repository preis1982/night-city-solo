<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'

interface TableInfo { id: string, name: string, category: string, roll: string, pack: string }
interface NpcInfo {
  id: string, name: string, tier: string, description?: string, pack: string, hp: number
  stats: Record<string, number>, armor: { head: number, body: number }, skills: Record<string, number>
  weapons: { name: string, skill: string, damage: string, rof: number, notes?: string }[]
  cyberware: string[], gear: string[], behavior: string[]
}
export interface ShopItem { id: string, name: string, kind: string, price: number, description: string, availability: string, pack: string }
export interface ContentSummary {
  items?: ShopItem[]
  packs: { id: string, name: string, attribution?: string }[]
  tables: TableInfo[]
  oracles: { id: string, name: string, likelihoods: { id: string, label: string }[], pack: string }[]
  npcs: NpcInfo[]
  errors: string[]
}

const props = defineProps<{ content: ContentSummary | null, busy: boolean, eddies?: number, inCombat?: boolean }>()
const emit = defineEmits<{ act: [Action], reload: [] }>()

const tab = ref<'tables' | 'enemies' | 'shop' | 'import'>('tables')
const shopKinds = ['weapon', 'armor', 'consumable', 'gear', 'ammo', 'cyberware']
const shop = computed(() => shopKinds.map(k => [k, (props.content?.items ?? []).filter(i => i.kind === k && (!q.value || match(i.name) || match(i.description)))] as const).filter(([, l]) => l.length))
const q = ref('')
const openNpc = ref<string | null>(null)
const spawnCount = reactive<Record<string, number>>({})

const match = (s: string) => s.toLowerCase().includes(q.value.toLowerCase())
const tablesByCat = computed(() => {
  const groups: Record<string, TableInfo[]> = {}
  for (const t of props.content?.tables ?? []) {
    if (q.value && !match(t.name) && !match(t.id) && !match(t.category)) continue
    ;(groups[t.category] ??= []).push(t)
  }
  return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b))
})
const tierOrder = { mook: 0, lieutenant: 1, miniboss: 2, boss: 3 } as Record<string, number>
const npcs = computed(() => (props.content?.npcs ?? [])
  .filter(n => !q.value || match(n.name) || match(n.tier))
  .sort((a, b) => tierOrder[a.tier]! - tierOrder[b.tier]! || a.name.localeCompare(b.name)))

// ---- import ----
const imp = reactive({ id: '', name: '', roll: 'd6', category: '', text: '' })
const impResult = ref<{ ok: boolean, errors?: string[], table?: { entries: unknown[] } } | null>(null)
async function runImport(dryRun: boolean) {
  impResult.value = await $fetch('/api/content/import', { method: 'POST', body: { ...imp, category: imp.category || undefined, dryRun } })
  if (impResult.value?.ok && !dryRun) emit('reload')
}
</script>

<template>
  <div class="panel stack compendium">
    <div class="row tabs">
      <button :class="{ on: tab === 'tables' }" @click="tab = 'tables'">Tables</button>
      <button :class="{ on: tab === 'enemies' }" @click="tab = 'enemies'">Enemies</button>
      <button :class="{ on: tab === 'shop' }" @click="tab = 'shop'">Shop</button>
      <button :class="{ on: tab === 'import' }" @click="tab = 'import'">Import</button>
    </div>
    <input v-if="tab !== 'import'" v-model="q" placeholder="search…">
    <div v-if="content?.errors.length" class="warn small" :title="content.errors.join('\n')">⚠ {{ content.errors.length }} content problem(s) — hover</div>

    <template v-if="tab === 'tables'">
      <div v-for="[cat, list] in tablesByCat" :key="cat">
        <h2>{{ cat }}</h2>
        <div v-for="t in list" :key="t.id" class="line">
          <span :title="`${t.id} · ${t.roll} · ${t.pack}`">{{ t.name }}</span>
          <button :disabled="busy" class="mini" @click="emit('act', { type: 'table.roll', tableId: t.id })">roll</button>
        </div>
      </div>
    </template>

    <template v-else-if="tab === 'enemies'">
      <div v-for="n in npcs" :key="n.id" class="npc">
        <div class="line">
          <span class="clickable" @click="openNpc = openNpc === n.id ? null : n.id">
            <span class="tier" :class="n.tier">{{ n.tier }}</span> {{ n.name }}
          </span>
          <span class="row">
            <input v-model.number="spawnCount[n.id]" type="number" min="1" max="20" placeholder="1" class="count">
            <button :disabled="busy" class="mini" @click="emit('act', { type: 'npc.spawn', template: n.id, count: spawnCount[n.id] || 1 })">spawn</button>
          </span>
        </div>
        <div v-if="openNpc === n.id" class="sheet small">
          <div class="dim">{{ n.description }}</div>
          <div>HP <b>{{ n.hp }}</b> · SP head {{ n.armor.head }} / body {{ n.armor.body }}</div>
          <div class="stats">
            <span v-for="(v, k) in n.stats" :key="k">{{ k }} <b>{{ v }}</b></span>
          </div>
          <div><span class="dim">Skills:</span> {{ Object.entries(n.skills).map(([k, v]) => `${k} ${v}`).join(', ') }}</div>
          <div v-for="w in n.weapons" :key="w.name">⌖ {{ w.name }} — {{ w.damage }}, ROF {{ w.rof }} ({{ w.skill }}){{ w.notes ? ` · ${w.notes}` : '' }}</div>
          <div v-if="n.cyberware.length"><span class="dim">Cyber:</span> {{ n.cyberware.join(', ') }}</div>
          <div v-if="n.gear.length"><span class="dim">Gear:</span> {{ n.gear.join(', ') }}</div>
          <div v-if="n.behavior.length"><span class="dim">Behaviour:</span> {{ n.behavior.join(', ').replaceAll('_', ' ') }}</div>
          <div class="dim">pack: {{ n.pack }}</div>
        </div>
      </div>
    </template>

    <template v-else-if="tab === 'shop'">
      <div class="dim small">You have <b>{{ eddies ?? 0 }}eb</b>.{{ inCombat ? ' No shopping mid-fight.' : '' }} Selling pays half.</div>
      <div v-for="[kind, list] in shop" :key="kind">
        <h2>{{ kind }}</h2>
        <div v-for="it in list" :key="it.id" class="line" :title="it.description">
          <span>{{ it.name }} <span class="dim small">{{ it.availability !== 'everywhere' ? it.availability : '' }}</span></span>
          <button v-if="it.kind === 'cyberware'" class="mini" :disabled="busy || inCombat || (eddies ?? 0) < it.price" :title="`${it.description} Installed by a ripperdoc; costs Humanity.`" @click="emit('act', { type: 'cyber.install', itemId: it.id })">install {{ it.price }}eb</button>
          <button v-else class="mini" :disabled="busy || inCombat || (eddies ?? 0) < it.price" @click="emit('act', { type: 'item.buy', itemId: it.id, qty: 1 })">{{ it.price }}eb</button>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="dim small">Paste a table: one entry per line, starting with a number or range (<code>1-3 text</code>). Saved to your private <code>homebrew</code> pack.</div>
      <div class="row">
        <input v-model="imp.name" placeholder="name" style="flex: 1" @input="imp.id = imp.id || ''">
        <select v-model="imp.roll"><option v-for="d in ['d6', '2d6', 'd10', '2d10', 'd20', 'd100']" :key="d">{{ d }}</option></select>
      </div>
      <div class="row">
        <input v-model="imp.id" placeholder="id (e.g. my.bars)" style="flex: 1">
        <input v-model="imp.category" placeholder="category" style="width: 100px">
      </div>
      <textarea v-model="imp.text" rows="8" placeholder="1-2 A quiet night&#10;3-5 Something's off&#10;6 Gunfire" />
      <div class="row">
        <button @click="runImport(true)">Check</button>
        <button class="primary" @click="runImport(false)">Save</button>
      </div>
      <div v-if="impResult" :class="impResult.ok ? 'ok' : 'warn'" class="small">
        <template v-if="impResult.ok">✓ {{ impResult.table?.entries.length }} entries OK</template>
        <div v-for="e in impResult.errors" :key="e">✗ {{ e }}</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.compendium { min-height: 0; }
.tabs button.on { border-color: var(--neon); color: var(--neon); }
.line { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 2px 0; }
.mini { padding: 1px 8px; font-size: 12px; }
.count { width: 46px; padding: 1px 4px; font-size: 12px; }
.clickable { cursor: pointer; }
.tier { font-size: 10px; text-transform: uppercase; padding: 0 4px; border: 1px solid var(--line); border-radius: 3px; color: var(--dim); }
.tier.lieutenant { color: var(--cyan); border-color: var(--cyan); }
.tier.miniboss { color: var(--neon); border-color: var(--neon); }
.tier.boss { color: var(--red); border-color: var(--red); }
.sheet { border-left: 2px solid var(--line); padding: 4px 8px; margin: 4px 0 8px; display: flex; flex-direction: column; gap: 3px; }
.stats { display: flex; flex-wrap: wrap; gap: 2px 10px; }
.warn { color: var(--red); }
.ok { color: var(--green); }
.small { font-size: 12px; }
code { color: var(--cyan); }
</style>
