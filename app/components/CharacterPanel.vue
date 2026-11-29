<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { STATS, type PlayerCharacter } from '~~/engine/types'
import { rankCost, ROLES, skillCost } from '~~/engine/roles'

const props = defineProps<{ pc: PlayerCharacter, busy: boolean, campaign?: string }>()
const emit = defineEmits<{ act: [Action] }>()

const editing = ref(false)
const draft = ref<PlayerCharacter>(structuredClone(toRaw(props.pc)))
watch(() => props.pc, pc => { if (!editing.value) draft.value = structuredClone(toRaw(pc)) })

const skills = computed(() => [...props.pc.skills]
  .map(s => ({ ...s, base: props.pc.stats[s.stat] + s.level }))
  .sort((a, b) => b.base - a.base || a.name.localeCompare(b.name)))

function startEdit() { draft.value = structuredClone(toRaw(props.pc)); editing.value = true }
function save() {
  draft.value.skills = draft.value.skills.filter(s => s.name.trim())
  emit('act', { type: 'pc.set', pc: { ...draft.value, injuries: draft.value.injuries ?? [] } })
  editing.value = false
}
const addSkill = () => draft.value.skills.push({ name: '', stat: 'REF', level: 2 })

const dying = computed(() => props.pc.hp < 1 && (props.pc.deathSaves ?? 0) >= 0)
const dead = computed(() => (props.pc.deathSaves ?? 0) < 0)
const woundState = computed(() => dead.value ? 'flatlined' : dying.value ? 'dying' : props.pc.hp <= props.pc.maxHp / 2 ? 'seriously wounded' : '')
const armorWorn = computed(() => !!props.pc.armorMax && (props.pc.armor.head < props.pc.armorMax.head || props.pc.armor.body < props.pc.armorMax.body))
const restDays = ref(1)
const repair = ref(true)
const clinic = ref(false)
const therapy = ref(false)
const THERAPY_PER_DAY = 200
const humanityMax = computed(() => props.pc.stats.EMP * 10)
const hum = computed(() => props.pc.humanity ?? humanityMax.value)
const humState = computed(() => (hum.value < 1 ? 'cyberpsychosis' : hum.value < 20 ? 'on the edge' : hum.value < 40 ? 'cold' : ''))
const effEmp = computed(() => Math.min(props.pc.stats.EMP, Math.floor(hum.value / 10)))
// mirrors engine/economy.ts tuning (display only; the engine charges the real amount)
const CLINIC_PER_DAY = 150, REPAIR_PER_SP = 20
const repairFee = computed(() => {
  const max = props.pc.armorMax ?? props.pc.armor
  return ((max.head - props.pc.armor.head) + (max.body - props.pc.armor.body)) * REPAIR_PER_SP
})
const restFee = computed(() => (clinic.value ? (restDays.value || 1) * CLINIC_PER_DAY : 0) + (repair.value ? repairFee.value : 0) + (therapy.value ? (restDays.value || 1) * THERAPY_PER_DAY : 0))
const role = computed(() => ROLES.find(r => r.id === props.pc.roleId) ?? ROLES.find(r => r.name.toLowerCase() === props.pc.role.toLowerCase()))
const rank = computed(() => props.pc.roleRank ?? 4)
const ip = computed(() => props.pc.ip ?? 0)
const signature = (name: string) => !!role.value?.skills.some(k => k.toLowerCase() === name.toLowerCase())
const luckLeft = computed(() => props.pc.luck ?? props.pc.stats.LUCK)
const TABS = ['stats', 'inventory', 'skills', 'rest'] as const
type Tab = typeof TABS[number]
const tab = ref<Tab>('stats')
onMounted(() => { const t = localStorage.getItem('character:tab'); if (t && (TABS as readonly string[]).includes(t)) tab.value = t as Tab })
function setTab(t: Tab) { tab.value = t; localStorage.setItem('character:tab', t) }
const inventory = computed(() => [...(props.pc.inventory ?? [])].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)))
</script>

<template>
  <CollapsiblePanel id="character" title="Character">
    <template #summary>
      <span class="sumline"><b class="neon">{{ pc.name }}</b> <span class="eb" :class="{ debt: (pc.eddies ?? 0) < 0 }" title="eddies">{{ pc.eddies ?? 0 }}eb</span> <span class="dim rolebit">{{ role?.name ?? pc.role }} {{ rank }}</span></span>
    </template>
    <template #actions>
      <button v-if="!editing" class="mini" @click="startEdit">edit</button>
      <NuxtLink v-if="!editing && campaign" class="mini newpc" :to="{ path: '/create', query: { campaign } }" title="make a new character for this campaign (replaces this one)">new</NuxtLink>
    </template>

    <template v-if="!editing">
      <!-- always visible: who, how hurt, how much luck -->
      <div class="bars">
        <div class="hp" :class="{ dying, wounded: woundState === 'seriously wounded' }" :title="`HP ${pc.hp}/${pc.maxHp}`"><div class="bar" :style="{ width: `${Math.max(0, 100 * pc.hp / pc.maxHp)}%` }" /><span>HP {{ pc.hp }}/{{ pc.maxHp }}{{ woundState ? ` · ${woundState}` : '' }}</span></div>
        <div class="hp hum" :class="{ cold: hum < 40, edge: hum < 20 }" :title="`Humanity: effective EMP ${effEmp}`"><div class="bar" :style="{ width: `${Math.max(0, 100 * hum / humanityMax)}%` }" /><span>Humanity {{ hum }}/{{ humanityMax }}{{ humState ? ` · ${humState}` : '' }}</span></div>
      </div>
      <div class="line small">
        <span>SP {{ pc.armor.head }}/{{ pc.armor.body }}<span v-if="armorWorn" class="warn"> worn</span></span>
        <span class="row luck" style="gap: 3px">
          Luck <b>{{ luckLeft }}</b>/{{ pc.stats.LUCK }}
          <template v-if="(pc.luckPrepared ?? 0) > 0"><span class="neon2">+{{ pc.luckPrepared }} next</span><button class="mini" :disabled="busy" title="cancel" @click="emit('act', { type: 'luck.prepare', points: 0 })">×</button></template>
          <template v-else><button v-for="n in [1, 2, 3]" :key="n" class="mini" :disabled="busy || luckLeft < n" :title="`add ${n} to your next check or attack`" @click="emit('act', { type: 'luck.prepare', points: n })">+{{ n }}</button></template>
        </span>
      </div>
      <div v-if="pc.injuries?.some(i => !i.treated)" class="small warnline">✚ {{ pc.injuries.filter(i => !i.treated).map(i => i.name).join(', ') }} <span class="dim">(−1 each, see Rest)</span></div>

      <nav class="ctabs">
        <button v-for="t in TABS" :key="t" :class="{ on: tab === t }" @click="setTab(t)">{{ t }}<span v-if="t === 'inventory'" class="count">{{ pc.weapons.length + inventory.length }}</span></button>
      </nav>

      <div v-if="tab === 'stats'" class="stack">
        <div class="stats">
          <div v-for="k in STATS" :key="k" class="stat"><small>{{ k }}</small>{{ pc.stats[k] }}</div>
        </div>
        <div class="rolebox small">
          <span><b>{{ role?.name ?? pc.role }}</b> rank {{ rank }} · <span class="neon2">{{ role?.ability }}</span></span>
          <span class="dim">{{ role?.description }}</span>
          <span class="row">IP <b>{{ ip }}</b><button class="mini" :disabled="busy || rank >= 10 || ip < rankCost(rank + 1)" :title="`rank ${rank + 1} costs ${rankCost(rank + 1)} IP`" @click="emit('act', { type: 'role.improve' })">rank up ({{ rankCost(rank + 1) }})</button></span>
        </div>
        <div v-if="pc.cyberware?.length" class="small chrome"><span class="dim">Chrome:</span>
          <span v-for="c in pc.cyberware" :key="c.id" class="implant">{{ c.name }}<button class="x" :disabled="busy" title="have a ripperdoc take it out (costs 20%, they buy it back at 30%)" @click="emit('act', { type: 'cyber.remove', id: c.id })">×</button></span>
        </div>
        <div v-if="pc.buffs?.length" class="small"><span class="dim">In your system:</span> {{ pc.buffs.map(b => `${b.name} ${b.value > 0 ? '+' : ''}${b.value}`).join(', ') }}</div>
        <div v-if="pc.confiscated?.length" class="small warnline">Confiscated: {{ pc.confiscated.map(w => w.name).join(', ') }}</div>
      </div>

      <div v-else-if="tab === 'inventory'" class="stack tight">
        <div v-for="w in pc.weapons" :key="w.name" class="line small"><span>⌖ {{ w.name }}</span><span class="dim">{{ w.damage }} · {{ w.skill }}</span></div>
        <div v-for="it in inventory" :key="it.id" class="line small inv">
          <span>{{ it.name }}<template v-if="it.qty > 1"> ×{{ it.qty }}</template><span v-if="it.equipped" class="dim"> (worn)</span></span>
          <span class="row" style="gap: 2px">
            <button v-if="it.kind === 'consumable'" class="mini" :disabled="busy || pc.hp >= pc.maxHp" @click="emit('act', { type: 'item.use', invId: it.id })">use</button>
            <button v-if="it.kind === 'armor' && !it.equipped" class="mini" :disabled="busy" @click="emit('act', { type: 'item.equip', invId: it.id })">wear</button>
            <button v-if="!it.equipped" class="mini" :disabled="busy" title="sell for half price" @click="emit('act', { type: 'item.sell', invId: it.id, qty: 1 })">sell</button>
          </span>
        </div>
        <div v-if="!inventory.length" class="dim small">Bag is empty.</div>
      </div>

      <div v-else-if="tab === 'skills'" class="stack tight">
        <div class="dim small">base = stat + level · ★ role skill · IP {{ ip }}</div>
        <div v-for="s in skills" :key="s.name" class="line small">
          <span>{{ s.name }} <span class="dim">{{ s.stat }}</span><span v-if="signature(s.name)" class="neon2" title="role signature skill"> ★</span></span>
          <span class="row" style="gap: 4px">
            <span><span class="dim">{{ s.level }} →</span> <b>{{ s.base }}</b></span>
            <button class="mini up" :disabled="busy || s.level >= 10 || ip < skillCost(s.level + 1, s.name)" :title="`${s.name} ${s.level + 1} costs ${skillCost(s.level + 1)} IP`" @click="emit('act', { type: 'skill.improve', skill: s.name })">+</button>
          </span>
        </div>
      </div>

      <div v-else class="stack tight">
        <div v-if="!dead" class="row">
          <button v-if="dying" class="mini danger" :disabled="busy" title="First Aid/Paramedic vs DV 13, −2 on yourself; failure = death save" @click="emit('act', { type: 'heal.stabilize', self: true })">stabilize</button>
          <button v-else class="mini" :disabled="busy || pc.hp >= pc.maxHp" title="First Aid vs DV 13 → +2d6 HP, once per scene" @click="emit('act', { type: 'heal.patch' })">first aid</button>
        </div>
        <div v-for="i in pc.injuries ?? []" :key="i.id" class="line small" :class="{ treated: i.treated }">
          <span>✚ {{ i.name }} <span class="dim">{{ i.treated ? 'treated' : '−1' }}</span></span>
          <button v-if="!i.treated" class="mini" :disabled="busy || dead" title="Paramedic check, −2 on yourself" @click="emit('act', { type: 'heal.treat', injuryId: i.id, self: true })">treat</button>
        </div>
        <div class="restbox">
          <div class="row small">
            Downtime <input v-model.number="restDays" type="number" min="1" max="60" class="num" title="days"> days
          </div>
          <div class="row small">
            <label :title="`get armor repaired: ${repairFee}eb`"><input v-model="repair" type="checkbox">fix armor <span class="dim">{{ repairFee }}eb</span></label>
            <label :title="`ripperdoc clinic: ${CLINIC_PER_DAY}eb/day, double healing, injuries treated`"><input v-model="clinic" type="checkbox">clinic <span class="dim">{{ CLINIC_PER_DAY }}/day</span></label>
            <label :title="`therapy: ${THERAPY_PER_DAY}eb/day, recover 1d6 Humanity per day`"><input v-model="therapy" type="checkbox">therapy <span class="dim">{{ THERAPY_PER_DAY }}/day</span></label>
          </div>
          <button class="mini primary" :disabled="busy || dying || restFee > (pc.eddies ?? 0)" :title="`heal ${clinic ? 'BODY×2' : 'BODY'} HP per day`" @click="emit('act', { type: 'rest', days: restDays || 1, repairArmor: repair && repairFee > 0, clinic, therapy })">rest {{ restDays || 1 }} day{{ (restDays || 1) > 1 ? 's' : '' }}{{ restFee ? ` · ${restFee}eb` : '' }}</button>
          <div class="dim small">lives at {{ pc.lifestyle?.name ?? 'Cube hotel' }} · rent {{ pc.lifestyle?.rent ?? 500 }}eb on the 1st</div>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="row">
        <input v-model="draft.name" placeholder="name" style="flex: 1">
        <select v-model="draft.roleId" style="width: 110px" @change="draft.role = ROLES.find(r => r.id === draft.roleId)?.name ?? draft.role">
          <option v-for="r in ROLES" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
        <input v-model.number="draft.roleRank" type="number" min="1" max="10" class="num" title="role rank">
      </div>
      <div class="stats">
        <label v-for="k in STATS" :key="k" class="stat"><small>{{ k }}</small><input v-model.number="draft.stats[k]" type="number" min="0" max="20"></label>
      </div>
      <div class="row small">
        HP <input v-model.number="draft.hp" type="number" class="num"> / <input v-model.number="draft.maxHp" type="number" class="num">
        SP <input v-model.number="draft.armor.head" type="number" class="num" title="head"> <input v-model.number="draft.armor.body" type="number" class="num" title="body">
      </div>
      <div class="skills-edit">
        <div v-for="(s, i) in draft.skills" :key="i" class="row">
          <input v-model="s.name" style="flex: 1" placeholder="skill">
          <select v-model="s.stat"><option v-for="k in STATS" :key="k">{{ k }}</option></select>
          <input v-model.number="s.level" type="number" min="0" max="10" class="num">
          <button class="mini" @click="draft.skills.splice(i, 1)">×</button>
        </div>
      </div>
      <div class="row">
        <button class="mini" @click="addSkill">+ skill</button>
        <span style="flex: 1" />
        <button class="mini" @click="editing = false">cancel</button>
        <button class="mini primary" :disabled="busy" @click="save">save</button>
      </div>
    </template>
  </CollapsiblePanel>
</template>

<style scoped>
.line { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.mini { padding: 1px 8px; font-size: 12px; }
.neon { color: var(--neon); }
.dim { color: var(--dim); }
.small { font-size: 12px; }
.stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; }
.stat { display: flex; flex-direction: column; align-items: center; background: #0e1118; border: 1px solid var(--line); border-radius: 4px; padding: 2px 0; font-weight: 600; }
.stat small { font-size: 9px; color: var(--dim); font-weight: 400; }
.stat input { width: 42px; text-align: center; padding: 1px; }
.num { width: 48px; padding: 2px 4px; }
.hp { position: relative; height: 16px; background: #1a1f2b; border-radius: 3px; font-size: 11px; }
.hp .bar { position: absolute; inset: 0 auto 0 0; background: #1f6b4a; border-radius: 3px; }
.hp.wounded .bar { background: #8a6a12; }
.hp.hum .bar { background: #3d5a9e; }
.hp.hum.cold .bar { background: #6a4a9e; }
.hp.hum.edge .bar { background: #9e2a5a; }
.hp.dying { outline: 1px solid var(--red); }
.warn { color: var(--red); }
.treated { opacity: .55; }
.heal { gap: 4px; align-items: center; }
.danger { border-color: var(--red); color: var(--red); }
.eb { color: var(--green); }
.sumline { margin-left: 4px; font-size: 13px; display: inline-flex; gap: 6px; align-items: baseline; text-transform: none; letter-spacing: 0; white-space: nowrap; overflow: hidden; min-width: 0; }
.sumline b, .sumline .eb { flex: none; }
.rolebit { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.bars { display: flex; flex-direction: column; gap: 3px; }
.ctabs { display: flex; gap: 2px; border-bottom: 1px solid var(--line); }
.ctabs button { border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; padding: 3px 8px; font-size: 12px; color: var(--dim); text-transform: capitalize; }
.ctabs .count { margin-left: 4px; font-size: 10px; color: var(--faint); }
.ctabs button.on { color: var(--accent); border-bottom-color: var(--accent); }
.tight { gap: 3px; }
.warnline { color: var(--amber); }
.restbox { display: flex; flex-direction: column; gap: 5px; border-top: 1px solid var(--line); padding-top: 6px; }
.restbox label { display: inline-flex; gap: 3px; align-items: center; }
.rolebox { display: flex; flex-direction: column; gap: 3px; border-left: 2px solid var(--neon); padding-left: 8px; }
.neon2 { color: var(--neon); }
.luck .mini, .up { padding: 0 6px; font-size: 11px; }
.eb.debt { color: var(--red); }
.inv .mini { padding: 0 5px; font-size: 11px; }
.hp span { position: relative; padding-left: 6px; line-height: 16px; }
.skills-edit { max-height: 260px; overflow-y: auto; display: flex; flex-direction: column; gap: 3px; }
details summary { cursor: pointer; margin-bottom: 4px; }
.implant { margin-right: 6px; } .implant .x { border: 0; background: none; padding: 0 3px; color: var(--faint); font-size: 11px; } .implant .x:hover { color: var(--danger); }
.warnline { color: var(--warn); }
.newpc { font-size: 12px; padding: 1px 8px; border: 1px solid var(--line); border-radius: 4px; color: var(--dim); text-decoration: none; }
.newpc:hover { color: var(--accent); border-color: var(--accent); }
</style>
