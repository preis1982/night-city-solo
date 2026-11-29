<script setup lang="ts">
// Paste or type an enemy from a book you own; check it, preview how fights against it go, save it privately.
import { guessTier, type ParsedEnemy } from '~~/engine/content/import'
import { STATS } from '~~/engine/types'
import { skillDef } from '~~/engine/rules'

const emit = defineEmits<{ saved: [] }>()
const BEHAVIORS: [string, string][] = [
  ['uses_cover', 'uses cover'], ['calls_backup', 'calls backup'], ['aggressive', 'aggressive'], ['berserk', 'berserk (melee, never stops)'],
  ['never_flees', 'never flees'], ['flees_when_seriously_wounded', 'runs when badly hurt'], ['arrests', 'arrests rather than kills'],
  ['executes', 'finishes off the downed'], ['dodges', 'dodges bullets'], ['machine', 'machine (drone/robot)'],
]
const paste = ref('')
const useLlm = ref(false)
const reading = ref(false)
const skillsAre = ref<'totals' | 'levels'>('totals')
const t = reactive({
  id: '', name: '', tier: 'mook' as 'mook' | 'lieutenant' | 'miniboss' | 'boss', description: '',
  stats: Object.fromEntries(STATS.map(s => [s, 5])) as Record<string, number>,
  hp: 30, head: 0, body: 7,
  skills: [] as { name: string, value: number }[],
  weapons: [] as { name: string, skill: string, damage: string, rof: number }[],
  cyberware: '', behavior: [] as string[],
})
const missing = ref<string[]>([])
const filled = ref<string[]>([])
const result = ref<{ ok: boolean, errors?: string[], warnings?: string[], balance?: { label: string, win: number, died: number, rounds: number }[], saved?: boolean } | null>(null)
const busy = ref(false)
const overwrite = ref(false)

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
watch(() => t.name, (n, old) => { if (!t.id || t.id === `my-${slug(old ?? '')}`) t.id = `my-${slug(n)}` })

async function read() {
  reading.value = true; result.value = null
  try {
    const r = await $fetch<{ parsed: ParsedEnemy, llmFilled: string[] }>('/api/content/enemy-parse', { method: 'POST', body: { text: paste.value, useLlm: useLlm.value } })
    const p = r.parsed
    if (p.name) t.name = p.name
    for (const s of STATS) if (p.stats[s] !== undefined) t.stats[s] = p.stats[s]!
    if (p.hp) t.hp = p.hp
    if (p.armor.head !== undefined) t.head = p.armor.head
    if (p.armor.body !== undefined) t.body = p.armor.body
    t.skills = Object.entries(p.skills).map(([name, value]) => ({ name, value }))
    t.weapons = p.weapons
    t.cyberware = p.cyberware.join(', ')
    missing.value = p.missing
    filled.value = r.llmFilled
    const best = Math.max(0, ...t.skills.map(s => s.value))
    t.tier = guessTier(t.hp, best)
  }
  finally { reading.value = false }
}

/** The template the engine stores: skills as totals (stat + level). */
const template = computed(() => ({
  id: t.id, name: t.name, tier: t.tier, description: t.description || undefined,
  stats: t.stats, hp: t.hp, armor: { head: t.head, body: t.body },
  skills: Object.fromEntries(t.skills.filter(s => s.name.trim()).map((s) => {
    const stat = skillDef(s.name)?.stat ?? 'REF'
    const total = skillsAre.value === 'levels' ? s.value + (t.stats[stat] ?? 0) : s.value
    return [s.name, total]
  })),
  weapons: t.weapons.filter(w => w.name.trim()).map(w => ({ ...w })),
  cyberware: t.cyberware.split(',').map(x => x.trim()).filter(Boolean),
  gear: [], behavior: t.behavior,
}))

async function submit(save: boolean) {
  busy.value = true; result.value = null
  try {
    type Res = { ok: boolean, errors?: string[], warnings?: string[], balance?: { label: string, win: number, died: number, rounds: number }[] }
    const r = await $fetch<Res>('/api/content/enemy', { method: 'POST', body: { template: template.value, dryRun: !save, balance: !save, overwrite: overwrite.value } })
    result.value = { ...r, saved: save && r.ok }
    if (save && r.ok) emit('saved')
  }
  finally { busy.value = false }
}
const pct = (n: number) => `${Math.round(n * 100)}%`
</script>

<template>
  <div class="panel stack enemy">
    <h2 style="margin: 0">Import an enemy</h2>
    <p class="dim small">Paste a stat block from a book you own (or type it). The app reads it into the form below; check and fix it, preview how fights go, then save. It goes to your private <b>homebrew</b> pack (never committed) and the GM can spawn it from then on.</p>
    <textarea v-model="paste" rows="7" placeholder="Dock Boss&#10;INT 6 REF 7 DEX 6 TECH 4 COOL 8 WILL 7 LUCK 5 MOVE 6 BODY 8 EMP 3&#10;HP 50  SP 11/13&#10;Skills: Handgun 14, Evasion 12, Intimidation 15&#10;Weapons: Very Heavy Pistol 4d6 ROF 1, Knife 1d6 ROF 2" />
    <div class="row">
      <button :disabled="reading || paste.trim().length < 5" @click="read">{{ reading ? 'reading…' : 'Read into the form' }}</button>
      <label class="small"><input v-model="useLlm" type="checkbox"> let the local model fill what the reader misses (slower)</label>
    </div>
    <div v-if="missing.length" class="small warn">Couldn't read: {{ missing.join(', ') }}. Fill those in below.</div>
    <div v-if="filled.length" class="small dim">Filled by the model (double-check): {{ filled.join(', ') }}</div>

    <div class="form">
      <label>Name <input v-model="t.name"></label>
      <label>Id <input v-model="t.id"></label>
      <label>Tier <select v-model="t.tier"><option>mook</option><option>lieutenant</option><option>miniboss</option><option>boss</option></select></label>
      <label class="span">Description <input v-model="t.description" placeholder="one line for the GM"></label>
    </div>
    <div class="stats">
      <label v-for="s in STATS" :key="s" class="small">{{ s }} <input v-model.number="t.stats[s]" type="number" min="0" max="20"></label>
    </div>
    <div class="row small">
      <label>HP <input v-model.number="t.hp" type="number" min="1" class="num"></label>
      <label>Armor head <input v-model.number="t.head" type="number" min="0" class="num"></label>
      <label>body <input v-model.number="t.body" type="number" min="0" class="num"></label>
    </div>
    <h2>Skills <span class="dim">the numbers are</span>
      <select v-model="skillsAre" class="small"><option value="totals">totals (stat + skill)</option><option value="levels">levels only (stat added for you)</option></select></h2>
    <div class="list">
      <div v-for="(k, i) in t.skills" :key="i" class="row"><input v-model="k.name" class="small"><input v-model.number="k.value" type="number" class="num small"><button class="mini" @click="t.skills.splice(i, 1)">×</button></div>
      <button class="mini" @click="t.skills.push({ name: '', value: 10 })">+ skill</button>
    </div>
    <h2>Weapons</h2>
    <div class="list">
      <div v-for="(w, i) in t.weapons" :key="i" class="row small">
        <input v-model="w.name" placeholder="name">
        <select v-model="w.skill"><option>Handgun</option><option>Shoulder Arms</option><option>Heavy Weapons</option><option>Melee Weapon</option><option>Brawling</option><option>Autofire</option></select>
        <input v-model="w.damage" placeholder="3d6" class="num">
        <label>ROF <input v-model.number="w.rof" type="number" min="1" max="5" class="num"></label>
        <button class="mini" @click="t.weapons.splice(i, 1)">×</button>
      </div>
      <button class="mini" @click="t.weapons.push({ name: '', skill: 'Handgun', damage: '3d6', rof: 1 })">+ weapon</button>
    </div>
    <label class="small">Cyberware (comma separated, flavour for the GM) <input v-model="t.cyberware"></label>
    <div class="behav small">
      <span class="dim">How they fight:</span>
      <label v-for="[b, label] in BEHAVIORS" :key="b"><input v-model="t.behavior" type="checkbox" :value="b"> {{ label }}</label>
    </div>

    <div class="row">
      <button :disabled="busy || !t.name" @click="submit(false)">Check + balance preview</button>
      <button class="primary" :disabled="busy || !t.name" @click="submit(true)">Save enemy</button>
      <label class="small"><input v-model="overwrite" type="checkbox"> overwrite one I saved before</label>
      <span v-if="busy" class="dim small">checking… (~5 s)</span>
    </div>
    <div v-if="result" class="small">
      <div v-if="result.saved" class="ok">✓ Saved "{{ t.name }}". It's in the Enemies tab and the GM can spawn it.</div>
      <div v-else-if="result.ok" class="ok">✓ Valid.</div>
      <div v-for="e in result.errors ?? []" :key="e" class="bad">✗ {{ e }}</div>
      <div v-for="w in result.warnings ?? []" :key="w" class="warn">! {{ w }}</div>
      <table v-if="result.balance" class="bal"><tbody>
        <tr><th>fight (careful starting Solo, 60 runs)</th><th>win</th><th>died</th><th>rounds</th></tr>
        <tr v-for="b in result.balance" :key="b.label"><td>{{ b.label }}</td><td>{{ pct(b.win) }}</td><td>{{ pct(b.died) }}</td><td>{{ b.rounds.toFixed(1) }}</td></tr>
      </tbody></table>
    </div>
  </div>
</template>

<style scoped>
.enemy textarea { width: 100%; font-size: 12px; }
.form { display: grid; grid-template-columns: 2fr 1.5fr 1fr; gap: 6px; }
.form label { display: flex; flex-direction: column; font-size: 12px; color: var(--dim); gap: 2px; }
.form .span { grid-column: 1 / -1; }
.stats { display: grid; grid-template-columns: repeat(10, 1fr); gap: 4px; }
.stats label { display: flex; flex-direction: column; color: var(--dim); }
.stats input { padding: 2px 4px; }
.list { display: flex; flex-direction: column; gap: 3px; }
.list > .mini { align-self: flex-start; }
input, select { padding: 2px 6px; }
.num { width: 70px; }
.behav { display: flex; flex-wrap: wrap; gap: 4px 12px; }
.ok { color: var(--success); } .bad { color: var(--danger); } .warn { color: var(--warn); }
.bal td, .bal th { padding: 2px 8px; text-align: left; }
.mini { padding: 1px 8px; font-size: 12px; }
h2 span { text-transform: none; letter-spacing: 0; }
</style>
