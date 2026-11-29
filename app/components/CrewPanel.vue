<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import type { GameState } from '~~/engine/types'

interface Tpl { id: string, name: string, tier: string, behavior: string[], description?: string }
const props = defineProps<{ state: GameState, busy: boolean, templates: Tpl[] }>()
const emit = defineEmits<{ act: [Action], turn: [{ text: string, actions?: Action[] }] }>()
const RATE: Record<string, number> = { mook: 120, lieutenant: 300, miniboss: 700 }
const hireable = computed(() => props.templates.filter(t => RATE[t.tier] && !t.behavior.includes('machine') && !/in a fight/.test(t.name)))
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
      <span class="dim">{{ c.until ? `until ${c.until}` : 'friend' }}</span>
      <button class="mini" :disabled="busy || !!state.combat" @click="emit('act', { type: 'crew.dismiss', id: c.npcId })">dismiss</button>
    </div>
    <div v-if="!crew.length" class="dim small">You work alone. Hire help, or ask a friendly contact to come along (People → recruit).</div>
    <div v-if="!state.combat && crew.length < 3" class="row">
      <select v-model="pick" class="small"><option value="">hire…</option><option v-for="t in hireable" :key="t.id" :value="t.id">{{ t.name }} ({{ RATE[t.tier] }}eb/day)</option></select>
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
</style>
