<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import type { GameState } from '~~/engine/types'

const props = defineProps<{ state: GameState, busy: boolean }>()
const emit = defineEmits<{ act: [Action], turn: [{ text: string, actions?: Action[] }] }>()
const offers = computed(() => props.state.gigOffers ?? [])
const postedToday = computed(() => props.state.gigBoardDate === props.state.date && offers.value.length > 0)
const active = computed(() => props.state.threads.filter(t => t.gig && t.status === 'open').length)
const rep = computed(() => props.state.pc.rep ?? 0)
const riskLabel = ['', 'low risk', 'real risk', 'serious danger']
</script>

<template>
  <CollapsiblePanel id="gigs" title="Gigs">
    <template #summary><span class="dim small sum">rep {{ rep }}/10 · {{ active }} active</span></template>
    <div class="row">
      <button class="mini" :disabled="busy || postedToday || !!state.combat" :title="postedToday ? 'new work comes in tomorrow' : 'check with the fixers for work'"
              @click="emit('turn', { text: 'I check in with the fixers for work.', actions: [{ type: 'gig.board' }] })">{{ postedToday ? 'board checked today' : '📟 look for work' }}</button>
      <span class="dim small">{{ rep < 2 ? 'small jobs until people know your name' : rep < 5 ? 'fixers are starting to call back' : 'you get the dangerous, well-paid calls' }}</span>
    </div>
    <div v-for="o in offers" :key="o.id" class="offer">
      <div class="line"><b class="small">{{ o.title }}</b><span class="pay small">{{ o.pay }}eb</span></div>
      <div class="dim small">{{ o.summary }}</div>
      <div class="row small">
        <span class="risk" :class="`r${o.risk}`">{{ '⚠'.repeat(o.risk) }} {{ riskLabel[o.risk] }}</span>
        <span class="dim">{{ o.days }} days once taken · offer ends {{ o.expires }}</span>
      </div>
      <div class="row">
        <button class="mini primary" :disabled="busy || active >= 3" @click="emit('turn', { text: `I take the job: ${o.title}.`, actions: [{ type: 'gig.accept', id: o.id }] })">take it</button>
        <button class="mini" :disabled="busy" @click="emit('act', { type: 'gig.decline', id: o.id })">pass</button>
      </div>
    </div>
  </CollapsiblePanel>
</template>

<style scoped>
.sum { margin-left: 4px; text-transform: none; letter-spacing: 0; }
.offer { border-left: 2px solid var(--line); padding: 2px 0 4px 8px; display: flex; flex-direction: column; gap: 3px; }
.line { display: flex; justify-content: space-between; gap: 6px; }
.pay { color: var(--success); white-space: nowrap; }
.risk.r1 { color: var(--dim); } .risk.r2 { color: var(--warn); } .risk.r3 { color: var(--danger); }
.mini { padding: 1px 8px; font-size: 12px; }
</style>
