<script setup lang="ts">
// Edit the rules the engine plays by. Only what differs from the house rules is saved (opt-in, private).
import type { Rules } from '~~/engine/rules'
import { setRules } from '~~/engine/rules'
import { ROLES } from '~~/engine/roles'
import { STATS } from '~~/engine/types'

const defaults = ref<Rules | null>(null)
const draft = ref<Rules | null>(null)
const sources = ref<string[]>([])
const msg = ref<{ ok: boolean, text: string, errors?: string[] } | null>(null)
const balance = ref<{ label: string, win: number, died: number, rounds: number }[] | null>(null)
const busy = ref(false)
const paste = ref('')
const section = ref<'stats' | 'skills' | 'roles' | 'combat' | 'healing' | 'economy'>('stats')

async function load() {
  const r = await $fetch<{ rules: Rules, defaults: Rules, sources: string[] }>('/api/content/rules')
  defaults.value = r.defaults
  draft.value = structuredClone(r.rules)
  sources.value = r.sources
}
onMounted(load)

/** Only the parts that differ from the house rules (objects recurse; arrays and values replace). */
function diff(a: any, b: any): any {
  if (JSON.stringify(a) === JSON.stringify(b)) return undefined
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(a)) { const d = diff(a[k], b[k]); if (d !== undefined) out[k] = d }
    return Object.keys(out).length ? out : undefined
  }
  return a
}
const overrides = computed(() => (draft.value && defaults.value ? diff(draft.value, defaults.value) ?? {} : {}))
const leaves = (o: unknown): number => (o && typeof o === 'object' && !Array.isArray(o) ? Object.values(o).reduce<number>((n, v) => n + leaves(v), 0) : 1)
const changeCount = computed(() => (Object.keys(overrides.value).length ? leaves(overrides.value) : 0))

// generic number/text fields by path
const get = (path: string) => path.split('.').reduce((o: any, k) => o?.[k], draft.value)
const dflt = (path: string) => path.split('.').reduce((o: any, k) => o?.[k], defaults.value)
function set(path: string, v: unknown) {
  const keys = path.split('.')
  const last = keys.pop()!
  const obj = keys.reduce((o: any, k) => o[k], draft.value)
  obj[last] = v
}
type F = { path: string, label: string, kind?: 'int' | 'num' | 'text', hint?: string }
const fields: Record<string, F[]> = {
  stats: [
    { path: 'stats.creation.points', label: 'Stat points at creation', kind: 'int' },
    { path: 'stats.creation.min', label: 'Lowest a stat can start', kind: 'int' },
    { path: 'stats.creation.max', label: 'Highest a stat can start', kind: 'int' },
    { path: 'derived.hp', label: 'Hit points', kind: 'text', hint: 'stats as names, e.g. 10 + 5 * ceil((BODY + WILL) / 2)' },
    { path: 'derived.humanity', label: 'Humanity', kind: 'text' },
    { path: 'derived.luck', label: 'Luck pool', kind: 'text' },
    { path: 'derived.seriouslyWounded', label: 'Seriously wounded at (fraction of max HP)', kind: 'num' },
    { path: 'derived.deathSave', label: 'Death save: succeed on d10 ≤', kind: 'text', hint: 'variables: BODY…, saves (made so far)' },
  ],
  skills: [
    { path: 'skills.creation.points', label: 'Skill points at creation', kind: 'int' },
    { path: 'skills.creation.max', label: 'Highest a skill can start', kind: 'int' },
    { path: 'skills.basic.level', label: 'Free level in basic skills', kind: 'int' },
    { path: 'skills.advanceCost', label: 'IP to raise a skill', kind: 'text', hint: 'variables: newLevel, cost (the skill\'s multiplier)' },
    { path: 'skills.max', label: 'Highest skill level', kind: 'int' },
  ],
  roles: [
    { path: 'roles.signatureBonus', label: 'Signature-skill bonus', kind: 'text', hint: 'variable: rank' },
    { path: 'roles.rankCost', label: 'IP to raise role rank', kind: 'text', hint: 'variable: newRank' },
    { path: 'roles.startRank', label: 'Starting rank', kind: 'int' },
    { path: 'roles.maxRank', label: 'Highest rank', kind: 'int' },
    { path: 'ip.session', label: 'IP per session', kind: 'int' },
    { path: 'ip.mainStage', label: 'IP per main-plot step', kind: 'int' },
    { path: 'ip.mainResolved', label: 'IP for finishing the main plot', kind: 'int' },
    { path: 'ip.sideResolved', label: 'IP for finishing a side thread', kind: 'int' },
  ],
  combat: [
    { path: 'combat.coverBonus', label: 'Cover adds to the DV', kind: 'int' },
    { path: 'combat.woundedPenalty', label: 'Seriously wounded: attack penalty', kind: 'int' },
    { path: 'combat.headshotPenalty', label: 'Headshot: to-hit penalty', kind: 'int' },
    { path: 'combat.headshotMultiplier', label: 'Headshot: damage multiplier', kind: 'int' },
    { path: 'combat.critSixes', label: 'Critical hit on this many 6s', kind: 'int' },
    { path: 'combat.critBonusDamage', label: 'Critical hit: bonus damage', kind: 'int' },
    { path: 'combat.meleeArmorFactor', label: 'Melee: armor counts ×', kind: 'num' },
    { path: 'combat.autofireRounds', label: 'Autofire: rounds used', kind: 'int' },
    { path: 'combat.autofireMaxMultiplier', label: 'Autofire: max damage multiplier', kind: 'int' },
    { path: 'combat.dodgeRef', label: 'REF needed to dodge bullets', kind: 'int' },
    { path: 'combat.civilianHp', label: 'HP of story NPCs who end up fighting', kind: 'int' },
  ],
  healing: [
    { path: 'healing.firstAidDv', label: 'First aid DV', kind: 'int' },
    { path: 'healing.firstAidHeal', label: 'First aid heals (dice)', kind: 'text' },
    { path: 'healing.stabilizeDv', label: 'Stabilize DV', kind: 'int' },
    { path: 'healing.treatInjuryDv', label: 'Treat an injury DV', kind: 'int' },
    { path: 'healing.selfTreatPenalty', label: 'Working on yourself: penalty', kind: 'int' },
    { path: 'healing.restHpPerBody', label: 'Rest: HP per day per BODY', kind: 'num' },
    { path: 'healing.injuryClearDays', label: 'Rest days that clear treated injuries', kind: 'int' },
    { path: 'healing.woundedCheckPenalty', label: 'Seriously wounded: skill check penalty', kind: 'int' },
    { path: 'humanity.permanentLossPerImplant', label: 'Humanity lost for good per implant', kind: 'int' },
    { path: 'humanity.therapyPerDay', label: 'Therapy per day (eb)', kind: 'int' },
  ],
  economy: [
    { path: 'economy.priceScale', label: 'All catalog prices ×', kind: 'num' },
    { path: 'economy.sellRate', label: 'Selling gets (fraction of price)', kind: 'num' },
    { path: 'economy.blackMarketMarkup', label: 'Black market markup ×', kind: 'num' },
    { path: 'economy.clinicPerDay', label: 'Clinic per day (eb)', kind: 'int' },
    { path: 'economy.repairPerSp', label: 'Armor repair per SP (eb)', kind: 'int' },
    { path: 'economy.startingEddies', label: 'Starting eddies', kind: 'int' },
    { path: 'economy.cabFare', label: 'Cab fare across districts', kind: 'int' },
  ],
}
function onInput(f: F, e: Event) {
  const v = (e.target as HTMLInputElement).value
  set(f.path, f.kind === 'text' ? v : f.kind === 'int' ? Math.round(Number(v)) : Number(v))
}
const changed = (path: string) => JSON.stringify(get(path)) !== JSON.stringify(dflt(path))

// range tables
const BANDS = ['melee', 'close', 'medium', 'far'] as const
const CLASSES = ['handgun', 'smg', 'shotgun', 'rifle'] as const

// skills list
const statsList = [...STATS]
function addSkill() { draft.value!.skills.list.push({ name: 'New skill', stat: 'INT', cost: 1 }) }
async function pasteSkills() {
  const r = await $fetch<{ skills: Rules['skills']['list'], errors: string[] }>('/api/content/skills-parse', { method: 'POST', body: { text: paste.value } })
  if (r.skills.length) draft.value!.skills.list = r.skills
  msg.value = { ok: r.errors.length === 0, text: `${r.skills.length} skills read from the paste${r.errors.length ? `; ${r.errors.length} line(s) skipped` : ''}. Check, then save.`, errors: r.errors }
}
const basicText = computed({ get: () => draft.value?.skills.basic.skills.join(', ') ?? '', set: v => { draft.value!.skills.basic.skills = v.split(',').map(x => x.trim()).filter(Boolean) } })

// roles
function roleSkills(id: string) { return draft.value?.roles.values[id]?.skills?.join(', ') ?? ROLES.find(r => r.id === id)!.skills.join(', ') }
function setRoleSkills(id: string, v: string) { (draft.value!.roles.values[id] ??= {}).skills = v.split(',').map(x => x.trim()).filter(Boolean) }
const ROLE_NUMS: { role: string, key: 'initiativePerRank' | 'healPerRank' | 'discountPerRank' | 'discountMax' | 'repairFactor' | 'stipendPerRank', label: string, dflt: number }[] = [
  { role: 'solo', key: 'initiativePerRank', label: 'Solo: initiative per rank', dflt: 1 },
  { role: 'medtech', key: 'healPerRank', label: 'Medtech: extra HP healed per rank', dflt: 1 },
  { role: 'fixer', key: 'discountPerRank', label: 'Fixer: discount per rank', dflt: 0.04 },
  { role: 'fixer', key: 'discountMax', label: 'Fixer: max discount', dflt: 0.4 },
  { role: 'tech', key: 'repairFactor', label: 'Tech: repair cost ×', dflt: 0.5 },
  { role: 'exec', key: 'stipendPerRank', label: 'Exec: monthly eb per rank', dflt: 150 },
]

async function check(save: boolean) {
  busy.value = true; msg.value = null
  try {
    const r = await $fetch<{ ok: boolean, errors?: string[], rules?: Rules, balance?: typeof balance.value }>('/api/content/rules', { method: 'POST', body: { overrides: overrides.value, dryRun: !save, balance: !save } })
    if (!r.ok) { msg.value = { ok: false, text: 'Not saved: fix these first', errors: r.errors }; return }
    if (r.balance) balance.value = r.balance
    if (save && r.rules) { setRules(r.rules); await load(); msg.value = { ok: true, text: changeCount.value ? 'Saved. The game now plays by these rules.' : 'Saved: you are back on the house rules.' } }
    else msg.value = { ok: true, text: 'These rules check out. The balance preview below uses them.' }
  }
  finally { busy.value = false }
}
async function reset() {
  if (!confirm('Go back to the house rules? Your rules file is deleted.')) return
  const r = await $fetch<{ rules: Rules }>('/api/content/rules', { method: 'DELETE' })
  setRules(r.rules); balance.value = null
  await load()
  msg.value = { ok: true, text: 'Back on the house rules.' }
}
const pct = (n: number) => `${Math.round(n * 100)}%`
</script>

<template>
  <div v-if="draft && defaults" class="rules">
    <div class="panel stack status">
      <div><b>{{ sources.includes('homebrew') ? 'House rules + your changes' : 'House rules' }}</b>
        <span class="dim small"> · {{ changeCount }} value{{ changeCount === 1 ? '' : 's' }} differ from the house rules{{ sources.length ? ` · from: ${sources.join(', ')}` : '' }}</span></div>
      <div class="dim small">Opt-in and private: only your changes are saved, to <code>content/private/homebrew/rules.yaml</code> (never committed, never in the Docker image). Changed values are highlighted.</div>
      <div class="row">
        <button :disabled="busy" @click="check(false)">Check + balance preview</button>
        <button class="primary" :disabled="busy" @click="check(true)">Save</button>
        <button :disabled="busy || !sources.includes('homebrew')" @click="reset">Reset to house rules</button>
        <span v-if="busy" class="dim small pulse">checking… (a quick balance run takes ~10 s)</span>
      </div>
      <div v-if="msg" class="small" :class="msg.ok ? 'ok' : 'bad'">{{ msg.text }}<div v-for="e in msg.errors ?? []" :key="e">· {{ e }}</div></div>
      <table v-if="balance" class="bal small">
        <tbody>
        <tr><th>fight (careful Solo, 60 runs)</th><th>win</th><th>died</th><th>rounds</th></tr>
        <tr v-for="b in balance" :key="b.label"><td>{{ b.label }}</td><td>{{ pct(b.win) }}</td><td>{{ pct(b.died) }}</td><td>{{ b.rounds.toFixed(1) }}</td></tr>
      </tbody>
      </table>
    </div>

    <nav class="row secs">
      <button v-for="s in ['stats', 'skills', 'roles', 'combat', 'healing', 'economy'] as const" :key="s" :class="{ on: section === s }" @click="section = s">{{ s }}</button>
    </nav>

    <div class="panel stack">
      <div v-for="f in fields[section]" :key="f.path" class="field" :class="{ changed: changed(f.path) }">
        <label class="small">{{ f.label }}<span v-if="f.hint" class="dim"> — {{ f.hint }}</span></label>
        <input :type="f.kind === 'text' ? 'text' : 'number'" :step="f.kind === 'num' ? 0.01 : 1" :value="get(f.path)" @change="onInput(f, $event)">
        <span class="dim small">house: {{ dflt(f.path) }}</span>
      </div>

      <template v-if="section === 'skills'">
        <div class="field wide" :class="{ changed: changed('skills.basic.skills') }">
          <label class="small">Basic skills (everyone gets the free level)</label>
          <input v-model.lazy="basicText">
        </div>
        <h2>Skill list <span class="dim">{{ draft.skills.list.length }} skills · cost ×2 = costs double to learn</span></h2>
        <details class="small">
          <summary>paste a skill list…</summary>
          <p class="dim">One skill per line with its stat in capitals, optional cost (x2). Lines without a stat become categories. E.g. <code>Interface (INT) x2</code></p>
          <textarea v-model="paste" rows="8" />
          <button class="mini" :disabled="!paste.trim()" @click="pasteSkills">replace the list with this</button>
        </details>
        <table class="skills small">
          <tbody>
          <tr><th>skill</th><th>stat</th><th>category</th><th>cost ×</th><th /></tr>
          <tr v-for="(k, i) in draft.skills.list" :key="i">
            <td><input v-model.lazy="k.name"></td>
            <td><select v-model="k.stat"><option v-for="st in statsList" :key="st">{{ st }}</option></select></td>
            <td><input v-model.lazy="k.category"></td>
            <td><input v-model.number="k.cost" type="number" min="1" max="4" class="num"></td>
            <td><button class="mini" @click="draft.skills.list.splice(i, 1)">×</button></td>
          </tr>
        </tbody>
        </table>
        <button class="mini" @click="addSkill">+ skill</button>
      </template>

      <template v-if="section === 'roles'">
        <h2>Role numbers</h2>
        <div v-for="n in ROLE_NUMS" :key="n.role + n.key" class="field">
          <label class="small">{{ n.label }}</label>
          <input type="number" step="0.01" :value="draft.roles.values[n.role]?.[n.key] ?? n.dflt" @change="(draft.roles.values[n.role] ??= {})[n.key] = Number(($event.target as HTMLInputElement).value)">
          <span class="dim small">house: {{ n.dflt }}</span>
        </div>
        <h2>Signature skills per role</h2>
        <div v-for="r in ROLES" :key="r.id" class="field wide">
          <label class="small">{{ r.name }}</label>
          <input :value="roleSkills(r.id)" @change="setRoleSkills(r.id, ($event.target as HTMLInputElement).value)">
        </div>
      </template>

      <template v-if="section === 'combat'">
        <h2>To-hit DV by range</h2>
        <table class="grid small">
          <tbody>
          <tr><th /><th v-for="b in BANDS" :key="b">{{ b }}</th></tr>
          <tr v-for="c in CLASSES" :key="c">
            <td>{{ c }}</td>
            <td v-for="b in BANDS" :key="b" :class="{ changed: draft.combat.rangeDv[c][b] !== defaults.combat.rangeDv[c][b] }"><input v-model.number="draft.combat.rangeDv[c][b]" type="number" class="num"></td>
          </tr>
          <tr><td>autofire</td><td v-for="b in BANDS" :key="b" :class="{ changed: draft.combat.autofireDv[b] !== defaults.combat.autofireDv[b] }"><input v-model.number="draft.combat.autofireDv[b]" type="number" class="num"></td></tr>
          <tr><td>throwing</td><td v-for="b in BANDS" :key="b" :class="{ changed: draft.combat.throwDv[b] !== defaults.combat.throwDv[b] }"><input v-model.number="draft.combat.throwDv[b]" type="number" class="num"></td></tr>
        </tbody>
        </table>
        <h2>Critical injuries <span class="dim">a crit picks one at random; the penalty applies to every check until treated</span></h2>
        <table class="skills small">
          <tbody>
          <tr><th>injury</th><th>penalty</th><th>what it does (told to the GM)</th><th /></tr>
          <tr v-for="(inj, i) in draft.combat.critInjuries" :key="i">
            <td><input v-model.lazy="inj.name"></td>
            <td><input v-model.number="inj.penalty" type="number" min="0" max="6" class="num"></td>
            <td><input v-model.lazy="inj.effect"></td>
            <td><button class="mini" :disabled="draft.combat.critInjuries.length <= 1" @click="draft.combat.critInjuries.splice(i, 1)">×</button></td>
          </tr>
        </tbody>
        </table>
        <button class="mini" @click="draft.combat.critInjuries.push({ name: 'New injury', penalty: 1 })">+ injury</button>
      </template>

      <template v-if="section === 'economy'">
        <h2>Exact prices <span class="dim">item id → eddies (overrides the scale)</span></h2>
        <div v-for="(v, id) in draft.economy.prices" :key="id" class="field">
          <label class="small">{{ id }}</label>
          <input v-model.number="draft.economy.prices[id]" type="number">
          <button class="mini" @click="delete draft.economy.prices[id]">×</button>
        </div>
        <div class="row"><input id="newprice" placeholder="item id, e.g. med-kit" class="small" @keyup.enter="draft.economy.prices[($event.target as HTMLInputElement).value.trim()] = 100; ($event.target as HTMLInputElement).value = ''"><span class="dim small">Enter to add (the Items tab lists the ids)</span></div>
      </template>
    </div>
  </div>
  <div v-else class="dim">loading rules…</div>
</template>

<style scoped>
.rules { display: flex; flex-direction: column; gap: 10px; grid-column: 1 / -1; }
.status code { color: var(--info); }
.secs button { text-transform: capitalize; }
.secs button.on { border-color: var(--accent); color: var(--accent); }
.field { display: grid; grid-template-columns: minmax(260px, 2fr) minmax(160px, 1.5fr) 1fr; gap: 8px; align-items: center; padding: 2px 4px; border-left: 2px solid transparent; }
.field.wide { grid-template-columns: minmax(200px, 1fr) 4fr; }
.field.changed, td.changed { border-left-color: var(--accent); background: color-mix(in srgb, var(--accent) 6%, transparent); }
.field input { padding: 3px 6px; }
table { border-collapse: collapse; }
th { text-align: left; color: var(--dim); font-weight: 400; padding: 2px 6px; }
td { padding: 1px 4px; }
td input, td select { padding: 2px 4px; width: 100%; }
.num { width: 64px !important; }
.skills { width: 100%; max-width: 900px; }
.grid td:first-child { color: var(--dim); }
textarea { width: 100%; }
.bal { max-width: 520px; }
.bal td, .bal th { padding: 2px 8px; }
.ok { color: var(--success); } .bad { color: var(--danger); }
.mini { padding: 1px 8px; font-size: 12px; }
.pulse { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .5; } }
@media (max-width: 760px) {
  .field, .field.wide { grid-template-columns: 1fr; gap: 2px; padding: 4px; }
  .skills, .grid, .bal { display: block; overflow-x: auto; }
}
</style>
