<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { currentStep, pathLabel } from '~~/engine/threads'
import type { GameState, StepPath, Thread } from '~~/engine/types'

const props = defineProps<{ state: GameState, busy: boolean, planning: string | null }>()
const emit = defineEmits<{ turn: [{ text: string, actions?: Action[] }], act: [Action], plan: [string] }>()

const open = computed(() => props.state.threads.filter(t => t.status === 'open' && t.known !== false)
  .sort((a, b) => (a.kind === 'main' ? -1 : b.kind === 'main' ? 1 : 0)))
const closed = computed(() => props.state.threads.filter(t => t.status !== 'open').slice(-8).reverse())
const planB = reactive<Record<string, string>>({})
/** Spoilers: the ways through and the steps ahead. Off by default; the GM judges what you do. */
const gmView = ref(false)
onMounted(() => { gmView.value = localStorage.getItem('threads:gmview') === '1' })
watch(gmView, v => localStorage.setItem('threads:gmview', v ? '1' : '0'))
const shownSteps = (t: Thread) => (gmView.value ? t.steps ?? [] : (t.steps ?? []).filter(st => st.status !== 'open' || st === currentStep(t)))
const burned = (t: Thread) => (currentStep(t)?.paths ?? []).filter(p => p.status === 'failed')
const newThread = ref('')

const icon: Record<StepPath['kind'], string> = { check: '🎲', pay: '💰', item: '🎒', fight: '⚔', go: '📍' }
const here = (p: StepPath) => p.kind !== 'go' || p.locationId === props.state.locationId
const placeName = (id?: string) => props.state.locations.find(l => l.id === id)?.name ?? 'there'
const affordable = (p: StepPath) => p.kind !== 'pay' || (props.state.pc.eddies ?? 0) >= (p.cost ?? 0)
const hasItem = (p: StepPath) => p.kind !== 'item' || (props.state.pc.inventory ?? []).some(i => i.qty > 0 && i.name.toLowerCase().includes((p.item ?? '').toLowerCase()))
const daysLeft = (t: Thread) => t.deadline ? Math.round((Date.parse(t.deadline) - Date.parse(props.state.date)) / 86_400_000) : null

function tryPath(t: Thread, p: StepPath) {
  const st = currentStep(t)!
  if (p.kind === 'go') return emit('turn', { text: `I head to ${placeName(p.locationId)}.`, actions: [{ type: 'location.enter', id: p.locationId! }] })
  emit('turn', { text: `${t.title} — ${st.title}: I ${p.text.replace(/^i /i, '')}.`, actions: [{ type: 'thread.attempt', id: t.id, stepId: st.id, pathId: p.id }] })
}
function ownPlan(t: Thread) {
  const st = currentStep(t)!
  const text = planB[t.id]?.trim()
  if (!text) return
  planB[t.id] = ''
  emit('turn', { text: `My own plan for "${st.title}" (${t.title}): ${text}` })
}
</script>

<template>
  <CollapsiblePanel id="threads" title="Threads">
    <template #summary><span class="dim small sum">{{ open.length }} open</span></template>
    <template #actions><label class="gmv small" title="show the hidden ways through each step and the steps ahead (spoilers)"><input v-model="gmView" type="checkbox"> GM view</label></template>
    <div v-for="t in open" :key="t.id" class="thread" :class="t.kind">
      <div class="head">
        <span class="small title">{{ t.kind === 'main' ? '★ ' : '' }}{{ t.title }}</span>
        <span v-if="t.pay" class="pay small">{{ t.pay }}eb</span>
        <span v-if="daysLeft(t) !== null" class="due small" :class="{ late: daysLeft(t)! <= 1 }" :title="`due ${t.deadline}`">{{ daysLeft(t)! <= 0 ? 'due today' : `${daysLeft(t)}d left` }}</span>
      </div>
      <div v-if="gmView && t.requirement" class="dim small req">{{ t.requirement }}</div>
      <div v-else-if="t.goal" class="dim small req">{{ t.goal }}</div>

      <ol v-if="t.steps?.length" class="steps">
        <li v-for="st in shownSteps(t)" :key="st.id" :class="st.status" class="small">
          <span class="mark">{{ st.status === 'done' ? '✓' : st.status === 'failed' ? '✗' : st === currentStep(t) ? '▸' : '·' }}</span>
          <span v-if="st === currentStep(t) && !gmView" class="dim">now: </span><span :class="{ now: st === currentStep(t) }">{{ st.title }}</span><span v-if="!st.critical && gmView" class="dim"> (optional)</span>
          <span v-if="st.outcome && st.status !== 'open'" class="dim"> — {{ st.outcome }}</span>
          <div v-if="gmView && st.detail && st === currentStep(t)" class="dim small detail" :title="st.detail">{{ st.detail.length > 220 ? st.detail.slice(0, 220) + '…' : st.detail }}</div>
          <div v-if="st === currentStep(t) && !gmView && burned(t).length" class="burned">tried: <span v-for="p in burned(t)" :key="p.id">✗ {{ p.text }}</span></div>
          <div v-if="st === currentStep(t) && gmView" class="ways">
            <template v-for="p in st.paths" :key="p.id">
              <button v-if="p.status === 'open'" class="way" :class="[p.kind, { hard: p.hardWay }]" :disabled="busy || !affordable(p) || !hasItem(p) || !!state.combat"
                      :title="pathLabel(p) + (!here(p) ? ' (travels there)' : '') + (!affordable(p) ? ' — not enough eddies' : '') + (!hasItem(p) ? ` — you don't have ${p.item}` : '')"
                      @click="tryPath(t, p)">
                <span class="ic">{{ icon[p.kind] }}</span> {{ p.text }}
                <span class="dim">{{ p.kind === 'check' ? `${p.skill} · ${p.difficulty}` : p.kind === 'pay' ? `${p.cost}eb` : p.kind === 'fight' ? `${p.count}× ${p.enemy}` : p.kind === 'item' ? p.item : '' }}</span>
              </button>
              <div v-else class="way gone small" :title="p.status">{{ p.status === 'failed' ? '✗' : '✓' }} {{ p.text }}</div>
            </template>
            <div v-if="!st.paths.some(p => p.improvised)" class="row planb">
              <input v-model="planB[t.id]" class="small" placeholder="or your own plan (once)…" :disabled="busy" @keyup.enter="ownPlan(t)">
              <button class="mini" :disabled="busy || !planB[t.id]?.trim()" @click="ownPlan(t)">try</button>
            </div>
          </div>
        </li>
      </ol>
      <div v-if="!gmView && t.notes.length" class="dim small latest">latest: {{ t.notes.at(-1) }}</div>
      <div v-if="!t.steps?.length" class="row small">
        <span class="dim">{{ planning === t.id ? 'the GM is working out what it will take…' : 'the GM hasn\'t worked this one out yet' }}</span>
        <button class="mini" :disabled="busy || !!planning" @click="emit('plan', t.id)">plan steps</button>
        <button class="mini" :disabled="busy" @click="emit('act', { type: 'thread.update', id: t.id, status: 'resolved', progressDelta: 0 })">resolve</button>
      </div>
      <details v-if="t.steps?.length && gmView" class="tools">
        <summary class="dim small">…</summary>
        <div class="row">
          <button class="mini" :disabled="busy || !currentStep(t)" title="the story already took care of this step" @click="emit('act', { type: 'thread.stepDone', id: t.id, note: 'handled in the story' })">mark step done</button>
          <button class="mini" :disabled="busy || !!planning" title="the GM works out new steps (keeps finished ones on the main plot)" @click="emit('plan', t.id)">re-plan</button>
          <button v-if="t.kind !== 'main'" class="mini" :disabled="busy" @click="emit('act', { type: 'thread.update', id: t.id, status: 'abandoned', progressDelta: 0 })">drop it</button>
        </div>
      </details>
    </div>
    <div v-if="!open.length" class="dim small">No open threads.</div>
    <details v-if="closed.length" class="closed">
      <summary class="dim small">closed ({{ closed.length }})</summary>
      <div v-for="t in closed" :key="t.id" class="small" :class="t.status">
        {{ t.status === 'resolved' ? '✓' : '✗' }} {{ t.title }} <span class="dim">{{ t.status === 'failed' ? `dead end: ${t.deadEnd}` : t.status }}</span>
      </div>
    </details>
    <details class="adder">
      <summary class="small dim">+ add thread</summary>
      <input v-model="newThread" placeholder="what's the lead?" @keyup.enter="emit('act', { type: 'thread.add', title: newThread }); newThread = ''">
    </details>
  </CollapsiblePanel>
</template>

<style scoped>
.sum { margin-left: 4px; text-transform: none; letter-spacing: 0; }
.thread { border-left: 2px solid var(--line); padding: 2px 0 6px 8px; display: flex; flex-direction: column; gap: 3px; }
.thread.main { border-left-color: var(--accent); }
.head { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
.title { font-weight: 600; }
.pay { color: var(--success); }
.due { color: var(--warn); } .due.late { color: var(--danger); }
.req { line-height: 1.35; }
.detail { margin: 2px 0 0 12px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.req { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.steps { list-style: none; margin: 2px 0 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.steps li.done { color: var(--dim); } .steps li.failed { color: var(--dim); text-decoration: line-through; }
.mark { display: inline-block; width: 12px; color: var(--info); }
.now { color: var(--text); font-weight: 600; }
.ways { display: flex; flex-direction: column; gap: 3px; margin: 3px 0 2px 12px; }
.way { text-align: left; padding: 2px 6px; font-size: 12px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; width: 100%; }
.way .ic { display: inline-block; width: 16px; }
.way .dim { margin-left: 4px; font-size: 11px; }
.way.fight { border-color: color-mix(in srgb, var(--danger) 35%, var(--line)); }
.way.pay { border-color: color-mix(in srgb, var(--success) 35%, var(--line)); }
.way.hard { border-color: var(--danger); color: var(--danger); }
.way.gone { color: var(--faint); text-decoration: line-through; border: 0; padding-left: 6px; }
.planb input { flex: 1; padding: 2px 6px; min-width: 0; }
.mini { padding: 1px 8px; font-size: 12px; }
.gmv { color: var(--dim); display: flex; align-items: center; gap: 3px; cursor: pointer; text-transform: none; }
.burned { margin-left: 12px; color: var(--faint); font-size: 11px; display: flex; flex-wrap: wrap; gap: 2px 8px; }
.latest { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tools summary, .closed summary, .adder summary { cursor: pointer; }
.closed .failed { color: var(--danger); } .closed .resolved { color: var(--success); }
</style>
