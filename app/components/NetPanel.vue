<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { canJackIn, TRACE_MAX, type NetAction } from '~~/engine/netrun'
import type { GameState } from '~~/engine/types'

const props = defineProps<{ state: GameState, busy: boolean }>()
const emit = defineEmits<{ turn: [{ text: string, actions?: Action[] }] }>()
const run = computed(() => props.state.netrun)
const active = computed(() => run.value?.status === 'active')
const node = computed(() => run.value?.floors[run.value.floor])
const blocked = computed(() => canJackIn(props.state))
const target = ref('')
const security = ref<'lax' | 'standard' | 'tight'>('standard')
const here = computed(() => props.state.locations.find(l => l.id === props.state.locationId)?.name)

const verbs: Record<NetAction, string> = { backdoor: 'break it', slide: 'slip past', zap: 'attack', eyedee: 'search it', control: 'take control', jackout: 'jack out' }
const options = computed<NetAction[]>(() => {
  const n = node.value
  if (!n) return ['jackout']
  if (n.kind === 'password' || n.kind === 'root') return ['backdoor', 'jackout']
  if (n.kind === 'ice') return ['zap', 'slide', 'jackout']
  if (n.kind === 'file') return ['eyedee', 'slide', 'jackout']
  return ['control', 'slide', 'jackout']
})
function act(a: NetAction) {
  const n = node.value
  emit('turn', { text: a === 'jackout' ? 'I jack out.' : `In the Net, at ${n?.name}: I ${verbs[a]}${a === 'slide' && n?.kind !== 'ice' ? ' and move on' : ''}.`, actions: [{ type: 'netrun.act', action: a }] })
}
function jackIn() {
  const t = target.value.trim() || here.value || 'the local network'
  emit('turn', { text: `I jack into ${t}.`, actions: [{ type: 'netrun.start', target: t, security: security.value }] })
}
</script>

<template>
  <CollapsiblePanel id="net" title="Net" :open="active">
    <template #summary><span class="dim small sum">{{ active ? `${run!.target} · trace ${run!.trace}/${TRACE_MAX}` : run ? `last run: ${run.status}` : 'jack in' }}</span></template>
    <template v-if="active">
      <div class="trace"><span v-for="i in TRACE_MAX" :key="i" :class="{ on: i <= run!.trace }" /></div>
      <ol class="floors">
        <li v-for="(f, i) in run!.floors" :key="i" :class="[f.kind, { now: i === run!.floor, done: f.done }]">
          <span class="ic">{{ f.kind === 'ice' ? (f.black ? '☠' : '◆') : f.kind === 'password' ? '🔒' : f.kind === 'file' ? '🗎' : f.kind === 'control' ? '⚙' : '◉' }}</span>
          <span v-if="i <= run!.floor || f.done">{{ f.name }}<span v-if="f.kind === 'ice' && !f.done" class="dim"> {{ f.hp }}/{{ f.maxHp }}{{ f.black ? ' black' : '' }}</span></span>
          <span v-else class="dim">??</span>
        </li>
      </ol>
      <div class="row">
        <button v-for="a in options" :key="a" class="mini" :class="{ danger: a === 'jackout' }" :disabled="busy" @click="act(a)">{{ verbs[a] }}</button>
      </div>
      <div v-if="run!.controls.length" class="small ok">You control: {{ run!.controls.join(', ') }}</div>
    </template>
    <template v-else>
      <div v-if="blocked" class="dim small">{{ blocked }}.</div>
      <template v-else>
        <input v-model="target" class="small" :placeholder="here ? `target (default: ${here})` : 'what are you jacking into?'">
        <div class="row">
          <select v-model="security" class="small"><option value="lax">lax security</option><option value="standard">standard</option><option value="tight">tight (corp)</option></select>
          <button class="mini primary" :disabled="busy || !!state.netrun && state.netrun.status === 'active'" @click="jackIn">jack in</button>
        </div>
      </template>
    </template>
  </CollapsiblePanel>
</template>

<style scoped>
.sum { margin-left: 4px; text-transform: none; letter-spacing: 0; }
.trace { display: flex; gap: 3px; }
.trace span { flex: 1; height: 6px; background: var(--panel-2); border: 1px solid var(--line); }
.trace span.on { background: var(--danger); border-color: var(--danger); }
.floors { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.floors li { padding: 2px 6px; border-left: 2px solid var(--line); }
.floors li.now { border-left-color: var(--info); color: var(--info); background: color-mix(in srgb, var(--info) 8%, transparent); }
.floors li.done { color: var(--faint); }
.floors li.ice:not(.done) .ic { color: var(--danger); }
.ic { display: inline-block; width: 18px; }
.mini { padding: 1px 8px; font-size: 12px; }
.danger { border-color: color-mix(in srgb, var(--danger) 50%, var(--line)); }
.ok { color: var(--success); }
input, select { padding: 2px 6px; }
</style>
