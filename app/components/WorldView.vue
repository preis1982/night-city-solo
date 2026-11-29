<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { ATTITUDES, type Faction, type Location, type Npc, type Thread, type World } from '~~/engine/types'

interface WorldData { world: World | null, factions: Faction[], locations: Location[], npcs: Npc[], threads: Thread[], locationId?: string, pc: string }

const props = defineProps<{ campaignId: string, busy: boolean, inCombat: boolean }>()
const emit = defineEmits<{ act: [Action, boolean], travel: [Location] }>()

const w = ref<WorldData | null>(null)
const spoilers = ref(false)
const tab = ref<'threads' | 'people' | 'places' | 'factions'>('threads')
const openThread = ref<string | null>(null)

async function load() { w.value = await $fetch<WorldData>(`/api/campaigns/${props.campaignId}/world`) }
watch(() => props.campaignId, load, { immediate: true })
defineExpose({ load })

const npc = (id?: string) => w.value?.npcs.find(n => n.id === id)
const loc = (id?: string) => w.value?.locations.find(l => l.id === id)
const fac = (id?: string) => w.value?.factions.find(f => f.id === id)
const show = (known: boolean | undefined) => spoilers.value || known !== false

const main = computed(() => w.value?.threads.find(t => t.id === w.value?.world?.plotThreadId))
const sides = computed(() => (w.value?.threads ?? []).filter(t => t.id !== main.value?.id && show(t.known))
  .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1)))
const hiddenThreads = computed(() => (w.value?.threads ?? []).filter(t => t.known === false).length)
const people = computed(() => (w.value?.npcs ?? []).filter(n => !n.hostile || n.plotRole)
  .filter(n => spoilers.value || n.known || n.plotRole === 'minor')
  .filter(n => spoilers.value || n.known)
  .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)))
const rank = (n: Npc) => ({ 'big-bad': 0, key: 1, contact: 2, minor: 3 } as Record<string, number>)[n.plotRole ?? 'minor'] ?? 4
const bigBadName = computed(() => {
  const bb = w.value?.world?.bigBad
  if (!bb) return ''
  return bb.kind === 'npc' ? npc(bb.id)?.name : fac(bb.id)?.name
})
const bigBadKnown = computed(() => {
  const bb = w.value?.world?.bigBad
  if (!bb) return false
  return bb.kind === 'npc' ? !!npc(bb.id)?.known : !!fac(bb.id)?.known
})
const regulars = (l: Location) => (w.value?.npcs ?? []).filter(n => n.locationId === l.id && n.status !== 'dead' && show(n.known))
const threadsAt = (l: Location) => (w.value?.threads ?? []).filter(t => t.status === 'open' && t.locationIds?.includes(l.id) && show(t.known))

function act(a: Action) { emit('act', a, false); setTimeout(load, 400) }
</script>

<template>
  <div v-if="w" class="worldview">
    <div v-if="!w.world" class="panel dim">
      This campaign has no generated world. Start a new campaign with “GM builds the world” to get a plot, threads, people and places.
    </div>

    <template v-else>
      <div class="whead">
        <div class="premise prose">{{ w.world.premise }}</div>
        <div class="row small">
          <span class="dim">tone: {{ w.world.tone || '—' }}</span>
          <span class="dim">· big bad: <b :class="{ blur: !spoilers && !bigBadKnown }">{{ spoilers || bigBadKnown ? bigBadName : 'unknown' }}</b></span>
          <span style="flex: 1" />
          <label class="dim" title="show GM secrets, hidden threads and people you haven't met"><input v-model="spoilers" type="checkbox"> GM spoilers</label>
        </div>
      </div>

      <!-- main plot -->
      <section v-if="main" class="panel plot">
        <div class="line"><h2>Main plot · {{ main.title }}</h2><span class="dim small">{{ main.status }}</span></div>
        <div class="small">{{ main.summary }}</div>
        <ol class="stages">
          <li v-for="(st, i) in main.stages" :key="i" :class="{ done: i < main.progress, now: i === main.progress && main.status === 'open', future: i > main.progress }">
            <span v-if="spoilers || i <= main.progress">{{ st }}</span><span v-else class="dim">— not reached yet —</span>
          </li>
        </ol>
        <div class="dim small">Goal: {{ main.goal }}</div>
        <div v-if="main.notes.length" class="notes small"><div v-for="(n, i) in main.notes.slice(-4)" :key="i">· {{ n }}</div></div>
        <div class="row">
          <button class="mini" :disabled="busy || main.progress === 0" @click="act({ type: 'thread.update', id: main.id, progressDelta: -1 })">stage −</button>
          <button class="mini" :disabled="busy" @click="act({ type: 'thread.update', id: main.id, progressDelta: 1 })">stage +</button>
        </div>
      </section>

      <div class="row tabs">
        <button :class="{ on: tab === 'threads' }" @click="tab = 'threads'">Threads</button>
        <button :class="{ on: tab === 'people' }" @click="tab = 'people'">People</button>
        <button :class="{ on: tab === 'places' }" @click="tab = 'places'">Places</button>
        <button :class="{ on: tab === 'factions' }" @click="tab = 'factions'">Factions</button>
      </div>

      <!-- threads -->
      <section v-if="tab === 'threads'" class="stack">
        <div v-for="t in sides" :key="t.id" class="panel thread" :class="[t.status, { hiddenT: t.known === false }]">
          <div class="line clickable" @click="openThread = openThread === t.id ? null : t.id">
            <b>{{ t.title }}</b>
            <span class="small dim">{{ t.kind ?? 'side' }} · {{ t.status }}{{ t.known === false ? ' · not discovered' : '' }}</span>
          </div>
          <div class="small">{{ t.goal || t.summary }}</div>
          <div class="small dim">
            <template v-if="t.giverId">from {{ npc(t.giverId)?.name }} · </template>
            <template v-if="t.locationIds?.length">at {{ t.locationIds.map(i => loc(i)?.name).join(', ') }}</template>
            <template v-if="t.reward"> · reward: {{ t.reward }}</template>
          </div>
          <template v-if="openThread === t.id">
            <div v-if="t.summary && t.goal" class="small">{{ t.summary }}</div>
            <div v-if="t.npcIds?.length" class="small">People: {{ t.npcIds.map(i => npc(i)?.name).filter(Boolean).join(', ') }}</div>
            <div v-if="spoilers && t.plotLink" class="small secret">Ties to the plot: {{ t.plotLink }}</div>
            <div v-if="t.notes.length" class="notes small"><div v-for="(n, i) in t.notes" :key="i">· {{ n }}</div></div>
            <div class="row">
              <button v-if="t.known === false" class="mini" :disabled="busy" @click="act({ type: 'thread.update', id: t.id, progressDelta: 0, known: true })">reveal</button>
              <button class="mini" :disabled="busy || t.progress === 0" @click="act({ type: 'thread.update', id: t.id, progressDelta: -1 })">progress −</button>
              <button class="mini" :disabled="busy" @click="act({ type: 'thread.update', id: t.id, progressDelta: 1 })">progress +</button>
              <button v-if="t.status === 'open'" class="mini" :disabled="busy" @click="act({ type: 'thread.update', id: t.id, status: 'resolved', progressDelta: 0 })">resolve</button>
              <button v-else class="mini" :disabled="busy" @click="act({ type: 'thread.update', id: t.id, status: 'open', progressDelta: 0 })">reopen</button>
            </div>
          </template>
        </div>
        <div v-if="!spoilers && hiddenThreads" class="dim small">{{ hiddenThreads }} thread(s) not discovered yet.</div>
      </section>

      <!-- people -->
      <section v-if="tab === 'people'" class="grid2">
        <div v-for="n in people" :key="n.id" class="panel person" :class="[n.plotRole, n.status, { unmet: !n.known }]">
          <div class="line"><b>{{ n.name }}</b><span class="small dim">{{ n.plotRole === 'big-bad' ? 'big bad' : n.plotRole }}{{ n.known ? '' : ' · not met' }}{{ n.status && n.status !== 'active' ? ` · ${n.status}` : '' }}</span></div>
          <div class="small dim">{{ [n.role, fac(n.factionId)?.name, n.locationId ? `usually at ${loc(n.locationId)?.name}` : ''].filter(Boolean).join(' · ') }}</div>
          <div v-if="n.description" class="small">{{ n.description }}</div>
          <div class="row small">
            attitude
            <select :value="n.attitude ?? 'neutral'" :disabled="busy" class="att" :class="n.attitude" @change="act({ type: 'npc.update', id: n.id, attitude: ($event.target as HTMLSelectElement).value as any })">
              <option v-for="a in ATTITUDES" :key="a" :value="a">{{ a }}</option>
            </select>
          </div>
          <div v-if="n.notes.length" class="notes small"><div v-for="(x, i) in n.notes.slice(-3)" :key="i">· {{ x }}</div></div>
          <div v-if="spoilers && n.secret" class="small secret">Secret: {{ n.secret }}</div>
        </div>
      </section>

      <!-- places -->
      <section v-if="tab === 'places'" class="grid2">
        <div v-for="l in w.locations" :key="l.id" class="panel place" :class="{ here: l.id === w.locationId, unvisited: !l.visited }">
          <div class="line"><b>{{ l.name }}</b><span class="small dim">{{ l.district }}{{ l.id === w.locationId ? ' · YOU ARE HERE' : l.visited ? ' · visited' : '' }}</span></div>
          <div class="small">{{ l.description }}</div>
          <div v-if="regulars(l).length" class="small"><span class="dim">Usually here:</span> {{ regulars(l).map(n => n.name).join(', ') }}</div>
          <div v-if="threadsAt(l).length" class="small"><span class="dim">Can be wrapped up here:</span> {{ threadsAt(l).map(t => t.title).join(', ') }}</div>
          <div v-if="l.notes.length" class="notes small"><div v-for="(x, i) in l.notes.slice(-3)" :key="i">· {{ x }}</div></div>
          <button v-if="l.id !== w.locationId" class="mini" :disabled="busy || inCombat" :title="inCombat ? 'finish the fight first' : 'travel here (the GM narrates the arrival)'" @click="emit('travel', l)">go here</button>
        </div>
      </section>

      <!-- factions -->
      <section v-if="tab === 'factions'" class="grid2">
        <div v-for="f in w.factions.filter(x => show(x.known))" :key="f.id" class="panel">
          <div class="line"><b>{{ f.name }}</b><span class="small dim">{{ f.kind }}{{ f.known ? '' : ' · unknown to you' }}</span></div>
          <div class="small">Wants: {{ f.goal }}</div>
          <div class="small">Attitude to {{ w.pc }}: <span class="att" :class="f.attitude">{{ f.attitude }}</span></div>
          <div class="small dim">Members: {{ w.npcs.filter(n => n.factionId === f.id && show(n.known)).map(n => n.name).join(', ') || '—' }}</div>
          <div v-if="f.clock" class="clock" :title="`${f.name}'s progress toward their goal: fills with time, set back when you act against them. ${f.clock.moves} move(s) made.`">
            <span v-for="i in f.clock.size" :key="i" :class="{ on: i <= f.clock.filled }" /><span class="dim small">&nbsp;{{ f.clock.filled }}/{{ f.clock.size }}{{ f.clock.moves ? ` · ${f.clock.moves} move${f.clock.moves > 1 ? 's' : ''} made` : '' }}</span>
          </div>
          <div v-if="f.notes.length" class="notes small"><div v-for="(x, i) in f.notes.slice(-3)" :key="i">· {{ x }}</div></div>
          <div v-if="spoilers && f.secret" class="small secret">Secret: {{ f.secret }}</div>
        </div>
      </section>
    </template>
  </div>
  <div v-else class="dim">loading world…</div>
</template>

<style scoped>
.worldview { max-width: 1000px; margin: 0 auto; padding: 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; height: 100%; width: 100%; }
.whead { display: flex; flex-direction: column; gap: 6px; }
.premise { font-size: 16px; }
.prose { font-family: Georgia, serif; line-height: 1.5; }
.panel { display: flex; flex-direction: column; gap: 5px; }
.line { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.clickable { cursor: pointer; }
h2 { margin: 0; }
.plot { border-color: var(--neon); }
.stages { margin: 4px 0; padding-left: 22px; font-size: 13px; display: flex; flex-direction: column; gap: 3px; }
.stages .done { color: var(--dim); text-decoration: line-through; }
.stages .now { color: var(--neon); }
.tabs button.on { border-color: var(--neon); color: var(--neon); }
.grid2 { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; }
.thread.resolved, .thread.abandoned { opacity: .55; }
.hiddenT { border-style: dashed; }
.person.big-bad { border-color: var(--red); }
.person.key { border-color: var(--cyan); }
.person.unmet { border-style: dashed; }
.person.dead { opacity: .45; }
.place.here { border-color: var(--neon); }
.place.unvisited { border-style: dashed; }
.notes { color: #b9c0d4; border-left: 2px solid var(--line); padding-left: 6px; }
.secret { color: var(--red); }
.blur { filter: blur(3px); }
.att.hostile { color: var(--red); } .att.unfriendly { color: #ff8a5c; } .att.friendly { color: var(--green); } .att.allied { color: var(--cyan); }
select.att { padding: 1px 4px; font-size: 12px; }
.mini { padding: 1px 8px; font-size: 12px; }
.small { font-size: 12px; }
.dim { color: var(--dim); }
.clock { display: flex; align-items: center; gap: 2px; }
.clock > span:not(.dim) { width: 14px; height: 8px; border: 1px solid var(--line); background: var(--panel-2); }
.clock > span.on { background: var(--warn); border-color: var(--warn); }
</style>
