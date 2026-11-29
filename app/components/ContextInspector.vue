<script setup lang="ts">
interface SectionReport { key: string, tokens: number, priority: number, kept: boolean, text: string }
interface Report { call: string, budget: number, tokens: number, sections: SectionReport[], system: string, promptTokens?: number, ms?: number, at: string }

const props = defineProps<{ campaignId: string }>()
const emit = defineEmits<{ close: [] }>()
const data = ref<{ budgets: Record<string, number>, calls: Record<string, Report> } | null>(null)
const tab = ref('narrator')
const open = reactive<Record<string, boolean>>({})

async function load() {
  data.value = await $fetch(`/api/campaigns/${props.campaignId}/context`)
  if (data.value && !data.value.calls[tab.value]) tab.value = Object.keys(data.value.calls)[0] ?? 'narrator'
}
onMounted(load)
const r = computed(() => data.value?.calls[tab.value])
const ORDER = ['planner', 'narrator', 'bookkeeper', 'digest']
const sysTokens = computed(() => (r.value ? Math.ceil(r.value.system.length / 4) : 0))
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="panel inspector">
      <div class="line">
        <h2 style="margin: 0">Context inspector · last turn</h2>
        <span class="row"><button class="mini" @click="load">refresh</button><button class="mini" @click="emit('close')">close</button></span>
      </div>
      <div class="row tabs">
        <button v-for="c in ORDER" :key="c" :class="{ on: tab === c }" :disabled="!data?.calls[c]" @click="tab = c">
          {{ c }}<small v-if="data?.calls[c]?.promptTokens"> · {{ data.calls[c]!.promptTokens }}t</small>
        </button>
      </div>
      <template v-if="r">
        <div class="small stats">
          <span>budget <b>{{ r.budget }}</b></span>
          <span>estimated <b :class="{ over: r.tokens > r.budget }">{{ r.tokens }}</b></span>
          <span v-if="r.promptTokens">actual prompt <b>{{ r.promptTokens }}</b> tokens</span>
          <span v-if="r.ms">took <b>{{ (r.ms / 1000).toFixed(1) }}s</b></span>
          <span class="dim">{{ new Date(r.at).toLocaleTimeString() }}</span>
        </div>
        <div class="bar">
          <div v-for="s in r.sections.filter(x => x.kept)" :key="s.key" class="seg" :style="{ flex: s.tokens }" :title="`${s.key}: ${s.tokens}t`" />
          <div class="seg sys" :style="{ flex: sysTokens }" :title="`system prompt: ${sysTokens}t`" />
        </div>
        <table>
          <thead><tr><th>section</th><th>prio</th><th>tokens</th><th /></tr></thead>
          <tbody>
            <tr class="sysrow" @click="open.__sys = !open.__sys"><td>system prompt</td><td>—</td><td>{{ sysTokens }}</td><td class="dim">{{ open.__sys ? '▾' : '▸' }}</td></tr>
            <tr v-if="open.__sys"><td colspan="4"><pre>{{ r.system }}</pre></td></tr>
            <template v-for="s in r.sections" :key="s.key">
              <tr :class="{ dropped: !s.kept }" @click="open[s.key] = !open[s.key]">
                <td>{{ s.key }}<span v-if="!s.kept" class="tag">dropped</span></td>
                <td>{{ s.priority }}</td><td>{{ s.tokens }}</td><td class="dim">{{ open[s.key] ? '▾' : '▸' }}</td>
              </tr>
              <tr v-if="open[s.key]"><td colspan="4"><pre>{{ s.text }}</pre></td></tr>
            </template>
          </tbody>
        </table>
      </template>
      <p v-else class="dim">Play a turn first: contexts are recorded per turn (kept in memory, cleared when the server restarts).</p>
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; background: #000a; display: grid; place-items: center; z-index: 30; }
.inspector { width: min(900px, 94vw); max-height: 88vh; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.line { display: flex; justify-content: space-between; align-items: center; }
.tabs button.on { border-color: var(--neon); color: var(--neon); }
.tabs small { color: var(--dim); }
.stats { display: flex; gap: 14px; flex-wrap: wrap; }
.over { color: var(--red); }
.bar { display: flex; height: 8px; gap: 1px; border-radius: 4px; overflow: hidden; }
.seg { background: var(--cyan); opacity: .75; }
.seg:nth-child(2n) { background: #4b8cff; }
.seg.sys { background: var(--dim); }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th { text-align: left; color: var(--dim); font-weight: 400; border-bottom: 1px solid var(--line); padding: 3px 6px; }
td { padding: 3px 6px; border-bottom: 1px solid #ffffff08; cursor: pointer; vertical-align: top; }
tr.dropped td { color: var(--dim); text-decoration: line-through; }
.tag { margin-left: 6px; font-size: 10px; color: var(--red); text-decoration: none; display: inline-block; }
pre { white-space: pre-wrap; margin: 0; font-size: 11px; color: #c9cfdc; background: #0e1118; padding: 6px; border-radius: 4px; cursor: text; }
.mini { padding: 1px 8px; font-size: 12px; }
.small { font-size: 12px; }
.dim { color: var(--dim); }
</style>
