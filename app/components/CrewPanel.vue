<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import type { GameState } from '~~/engine/types'
import { PERK_LABEL, type Perk } from '~~/engine/allies'

interface Tpl { id: string, name: string, tier: string, behavior: string[], description?: string, ally?: { rate: number, minRep: number, perk: Perk, personality: string, wants?: string } }
const props = defineProps<{ state: GameState, busy: boolean, templates: Tpl[] }>()
const emit = defineEmits<{ act: [Action], turn: [{ text: string, actions?: Action[] }] }>()
const RATE: Record<string, number> = { mook: 120, lieutenant: 300, miniboss: 700 }
const hireable = computed(() => props.templates.filter(t => !t.ally && RATE[t.tier] && !t.behavior.includes('machine') && !/in a fight/.test(t.name)))
const allies = computed(() => props.templates.filter(t => t.ally).sort((a, b) => a.ally!.minRep - b.ally!.minRep || a.ally!.rate - b.ally!.rate))
const rep = computed(() => props.state.pc.rep ?? 0)
const inCrew = (id: string) => (props.state.crew ?? []).some(c => props.state.npcs.find(n => n.id === c.npcId)?.templateId === id)
const met = (id: string) => props.state.npcs.some(n => n.templateId === id && n.status !== 'dead')
const allyDays = reactive<Record<string, number>>({})
function hireAlly(t: Tpl) {
  const d = allyDays[t.id] ?? 1
  emit('turn', { text: `I call ${t.name} and offer ${t.ally!.rate * d}eb for ${d} day${d > 1 ? 's' : ''} of work.`, actions: [{ type: 'crew.hire', template: t.id, days: d }] })
}
function meet(t: Tpl) {
  emit('turn', { text: `I go looking for ${t.name}.`, actions: [{ type: 'ally.meet', template: t.id }] })
}
const pick = ref('')
const days = ref(1)
const crew = computed(() => (props.state.crew ?? []).map(c => ({ ...c, npc: props.state.npcs.find(n => n.id === c.npcId)! })).filter(c => c.npc))
const cost = computed(() => (RATE[hireable.value.find(t => t.id === pick.value)?.tier ?? ''] ?? 0) * days.value)
function hire() {
  const t = hireable.value.find(x => x.id === pick.value)
  if (!t) return
  emit('turn', { text: `I hire a ${t.name.toLowerCase()} for ${days.value} day${days.value > 1 ? 's' : ''}.`, actions: [{ type: 'crew.hire', template: t.id, days: days.value }] })
}
</script>

<template>
  <CollapsiblePanel id="crew" title="Crew" :open="crew.length > 0">
    <template #summary><span class="dim small sum">{{ crew.length }}/3</span></template>
    <div v-for="c in crew" :key="c.npcId" class="mate small">
      <span><b>{{ c.npc.name }}</b> <span class="dim">{{ c.npc.status !== 'active' ? c.npc.status : c.npc.maxHp ? `${c.npc.hp}/${c.npc.maxHp} HP` : '' }}</span></span>
      <span class="dim">{{ templates.find(t => t.id === c.npc.templateId)?.ally?.perk ?? '' }} {{ c.until ? `· until ${c.until}` : '· friend' }}</span>
      <button class="mini" :disabled="busy || !!state.combat" @click="emit('act', { type: 'crew.dismiss', id: c.npcId })">dismiss</button>
    </div>
    <div v-if="!crew.length" class="dim small">You work alone. Hire help, or ask a friendly contact to come along (People → recruit).</div>
    <details v-if="!state.combat && crew.length < 3" class="allies">
      <summary class="small">people who'd work with you ({{ allies.filter(a => a.ally!.minRep <= rep).length }} of {{ allies.length }} at rep {{ rep }})</summary>
      <div v-for="t in allies" :key="t.id" class="ally small" :class="{ locked: t.ally!.minRep > rep }">
        <div class="line"><b>{{ t.name }}</b> <span class="perk">{{ t.ally!.perk }}</span>
          <span class="dim">{{ t.ally!.rate ? `${t.ally!.rate}eb/day` : 'not for money' }}{{ t.ally!.minRep ? ` · rep ${t.ally!.minRep}+` : '' }}</span></div>
        <div class="dim">{{ PERK_LABEL[t.ally!.perk] }}</div>
        <div v-if="!inCrew(t.id) && t.ally!.minRep <= rep" class="row">
          <template v-if="t.ally!.rate">
            <input v-model.number="allyDays[t.id]" type="number" min="1" max="14" placeholder="1" class="days">
            <button class="mini" :disabled="busy || (state.pc.eddies ?? 0) < t.ally!.rate * (allyDays[t.id] ?? 1)" @click="hireAlly(t)">hire {{ t.ally!.rate * (allyDays[t.id] ?? 1) }}eb</button>
          </template>
          <button v-else-if="!met(t.id)" class="mini" :disabled="busy" title="they show up around here; win them over, then recruit them from People" @click="meet(t)">look for them</button>
          <span v-else class="dim">met: win them over, then recruit them (People panel)</span>
        </div>
        <div v-else-if="inCrew(t.id)" class="ok">with you</div>
      </div>
    </details>
    <div v-if="!state.combat && crew.length < 3" class="row">
      <select v-model="pick" class="small"><option value="">hire muscle…</option><option v-for="t in hireable" :key="t.id" :value="t.id">{{ t.name }} ({{ RATE[t.tier] }}eb/day)</option></select>
      <input v-model.number="days" type="number" min="1" max="14" class="small days">
      <button class="mini" :disabled="busy || !pick || (state.pc.eddies ?? 0) < cost" @click="hire">hire {{ cost ? `${cost}eb` : '' }}</button>
    </div>
  </CollapsiblePanel>
</template>

<style scoped>
.sum { margin-left: 4px; text-transform: none; letter-spacing: 0; }
.mate { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.mini { padding: 1px 8px; font-size: 12px; }
select, input { padding: 2px 6px; }
.days { width: 52px; }
.allies summary { cursor: pointer; color: var(--info); }
.ally { border-left: 2px solid var(--line); padding: 3px 0 3px 8px; margin: 4px 0; display: flex; flex-direction: column; gap: 2px; }
.ally.locked { opacity: .5; }
.ally .line { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
.perk { color: var(--success); text-transform: uppercase; font-size: 10px; letter-spacing: .05em; }
.ok { color: var(--success); }
</style>
