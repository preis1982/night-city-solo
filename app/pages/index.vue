<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import type { GameEvent, GameState } from '~~/engine/types'
import type { ContentSummary } from '~/components/CompendiumPanel.vue'
import { shopAccess } from '~~/engine/economy'

interface LogEntry { turn: number, sceneNo: number | null, action: { type: string }, events: GameEvent[], narration: string[] }

const health = ref<{ ollama: { ok: boolean, loaded?: boolean, warming?: boolean, model: string, url: string, error?: string } } | null>(null)
const campaigns = ref<{ id: string, name: string }[]>([])
const currentId = ref<string | null>(null)
const state = ref<GameState | null>(null)
const log = ref<LogEntry[]>([])
const busy = ref(false)
const narrating = ref(false)
const thinking = ref(false)
const gmNote = ref<{ assessment: string, failed: string[], planMs?: number } | null>(null)
const error = ref('')

const question = ref('')
const playerText = ref('')
const sceneTitle = ref('')
const sceneIntent = ref('')
const sceneSummary = ref('')
const newThread = ref('')
const newNpc = ref('')
const newNpcRole = ref('')
const diceExpr = ref('2d6')
const newCampaign = ref('')
const logEl = ref<HTMLElement>()
const content = ref<ContentSummary | null>(null)
const view = ref<'play' | 'journal' | 'world'>('play')
const showNew = ref(false)
const newPitch = ref('')
const buildWorld = ref(true)
const makeCharacter = ref(true)
const building = ref('')
const reveal = ref<{ id: string, name: string, pitch: string, premise: string, opening: string, threads: string[], people: string[] } | null>(null)
const worldRef = ref<{ load: () => Promise<void> } | null>(null)
const here = computed(() => state.value?.locations?.find(l => l.id === state.value?.locationId) ?? null)

/** What situation are we in? Drives the header badge and a slight colour tint over the whole page. */
const mode = computed(() => {
  const s = state.value
  if (!s) return { id: 'none', label: '', detail: '' }
  if (s.pc.dead) return { id: 'dead', label: '✝ FLATLINED', detail: s.pc.killedBy ? `killed by ${s.pc.killedBy}` : s.pc.name }
  if (s.pc.hp < 1 && (s.pc.deathSaves ?? 0) >= 0) return { id: 'dying', label: '☠ DYING', detail: 'stabilize or flatline' }
  if (s.combat) {
    const cur = s.combat.order[s.combat.turn]
    return { id: 'combat', label: '⚔ COMBAT', detail: `round ${s.combat.round}${cur?.id === 'pc' ? ' · your turn' : ''}` }
  }
  if (s.netrun?.status === 'active') return { id: 'netrun', label: '⌁ IN THE NET', detail: `${s.netrun.target} · floor ${s.netrun.floor + 1}/${s.netrun.floors.length} · trace ${s.netrun.trace}/6` }
  if (s.stealth?.status === 'active') {
    const a = s.stealth.alert
    const level = a >= 4 ? 'alarmed' : a >= 2 ? 'suspicious' : 'calm'
    return { id: `stealth-${level}`, label: '🕶 STEALTH', detail: `${level} · alert ${a}/6` }
  }
  if (here.value?.safe) return { id: 'safehouse', label: '⌂ SAFEHOUSE', detail: here.value.name }
  return { id: 'explore', label: '', detail: here.value?.name ?? '' }
})
const heatList = computed(() => Object.entries(state.value?.heat ?? {}).filter(([, v]) => v > 0)
  .map(([who, value]) => ({ who, value, name: who === 'cops' ? 'police' : state.value?.factions.find(f => f.id === who)?.name ?? who }))
  .sort((a, b) => b.value - a.value).slice(0, 3))
const shop = computed(() => (state.value ? shopAccess(state.value) : { general: false, ripperdoc: false }))
async function setVendor(v: 'general' | 'gunshop' | 'blackmarket' | 'ripperdoc' | 'both' | null) {
  if (!here.value) return
  await act({ type: 'location.vendor', id: here.value.id, vendor: v })
}
async function toggleSafehouse() {
  if (!here.value) return
  await act({ type: 'location.safe', id: here.value.id, safe: !here.value.safe })
}
const session = ref<{ no: number, title: string, startedTurn: number } | null>(null)
const memory = ref<{ story: string, previously: string }>({ story: '', previously: '' })
const memoryBusy = ref('')

async function loadContent(reload = false) {
  content.value = await $fetch<ContentSummary>('/api/content', { query: reload ? { reload: '1' } : {} })
}
const currentOracle = computed(() => content.value?.oracles.find(o => o.id === state.value?.settings?.oracle) ?? content.value?.oracles[0])
const npcName = (id: string) => content.value?.npcs.find(n => n.id === id)?.name ?? id

async function loadCampaigns() {
  campaigns.value = await $fetch('/api/campaigns')
}
async function open(id: string) {
  currentId.value = id
  localStorage.setItem('campaign', id)
  const c = await $fetch<{ state: GameState, log: LogEntry[], session: typeof session.value, memory: typeof memory.value }>(`/api/campaigns/${id}`)
  state.value = c.state
  log.value = c.log
  session.value = c.session
  memory.value = c.memory
  scrollDown()
}
async function create() {
  if (!newCampaign.value.trim()) return
  const name = newCampaign.value.trim()
  const pitch = newPitch.value.trim()
  error.value = ''
  const c = await $fetch<{ id: string }>('/api/campaigns', { method: 'POST', body: { name } })
  if (makeCharacter.value) {
    // the creator builds the character first, then the world around them
    showNew.value = false
    newCampaign.value = ''
    newPitch.value = ''
    return navigateTo({ path: '/create', query: { campaign: c.id, world: buildWorld.value ? '1' : '0', pitch } })
  }
  if (buildWorld.value) {
    const ok = await generate(c.id, name, pitch)
    if (!ok) return
  }
  newCampaign.value = ''
  newPitch.value = ''
  showNew.value = false
  await loadCampaigns()
  await open(c.id)
}

/** GM builds plot, threads, people, factions and places, then opens the first scene (~1–2 min). */
async function generate(id: string, name: string, pitch: string) {
  building.value = 'The GM is building your world: cast and map, then plot and side threads, then the opening scene… (~1–2 min)'
  try {
    const r = await $fetch<{ state: GameState, narration: string }>(`/api/campaigns/${id}/world/generate`, { method: 'POST', body: { pitch }, timeout: 600_000 })
    const s = r.state
    reveal.value = {
      id, name, pitch,
      premise: s.world?.premise ?? '',
      opening: `${s.scene?.title ?? ''} — ${s.scene?.intent ?? ''}`,
      threads: s.threads.filter(t => t.known !== false).map(t => `${t.kind === 'main' ? '★ ' : ''}${t.title}`),
      people: s.npcs.filter(n => n.known).map(n => `${n.name}${n.role ? ` (${n.role})` : ''}`),
    }
    await loadCampaigns()
    await open(id)
    return true
  }
  catch (e: any) {
    error.value = `World generation failed: ${e?.data?.statusMessage ?? e.message}. The campaign was created without a world; try Reroll.`
    reveal.value = { id, name, pitch, premise: '', opening: '', threads: [], people: [] }
    await loadCampaigns()
    return false
  }
  finally { building.value = '' }
}

/** Throw this world away and build a new one with the same name and pitch. */
async function reroll() {
  if (!reveal.value) return
  const { id, name, pitch } = reveal.value
  await $fetch(`/api/campaigns/${id}`, { method: 'DELETE' })
  reveal.value = null
  const c = await $fetch<{ id: string }>('/api/campaigns', { method: 'POST', body: { name } })
  await generate(c.id, name, pitch)
}

async function deleteCampaign() {
  if (!currentId.value || !confirm('Delete this campaign permanently (log, sessions, everything)?')) return
  await $fetch(`/api/campaigns/${currentId.value}`, { method: 'DELETE' })
  localStorage.removeItem('campaign')
  currentId.value = null
  state.value = null
  await loadCampaigns()
}

/** GM sketches a tactical map for the current scene. */
async function drawMap(mode: 'auto' | 'reseed' | 'resketch' = 'auto') {
  if (!currentId.value) return
  memoryBusy.value = mode === 'reseed' ? 'rebuilding the layout…' : 'the GM is describing the place…'
  error.value = ''
  try {
    await $fetch(`/api/campaigns/${currentId.value}/scenes/map`, { method: 'POST', body: { mode } })
    await open(currentId.value)
  }
  catch (e: any) { error.value = `Map: ${e?.data?.statusMessage ?? e.message}` }
  finally { memoryBusy.value = '' }
}

/** The GM plans an infiltration of this place (~10 s) and it begins. */
async function sneakIn() {
  if (!currentId.value) return
  const objective = prompt('What do you want to do in there? (leave empty and the GM picks something fitting)') ?? null
  if (objective === null) return
  memoryBusy.value = 'the GM is casing the place…'
  error.value = ''
  try {
    await $fetch(`/api/campaigns/${currentId.value}/stealth/start`, { method: 'POST', body: { objective: objective.trim() || undefined } })
    await open(currentId.value)
    await narrateLatest()
  }
  catch (e: any) { error.value = `Infiltration: ${e?.data?.statusMessage ?? e.message}` }
  finally { memoryBusy.value = '' }
}

/** Travel from the World tab: the engine moves you, then the GM narrates the arrival as a normal turn. */
async function travel(l: { id: string, name: string }) {
  view.value = 'play'
  playerText.value = `I head to ${l.name}.`
  await gmTurn()
  worldRef.value?.load()
}

// ---- phones ----
const MTABS = [
  { id: 'story', label: 'Story', icon: '✎' }, { id: 'scene', label: 'Scene', icon: '⌖' }, { id: 'me', label: 'Me', icon: '☺' },
  { id: 'jobs', label: 'Jobs', icon: '★' }, { id: 'people', label: 'People', icon: '☷' },
] as const
const mtab = ref<typeof MTABS[number]['id']>('story')
const menuOpen = ref(false)
const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches
function scrollTop() { if (mtab.value !== 'story') nextTick(() => document.querySelector('main.grid')?.scrollTo({ top: 0 })) ; else scrollDown() }
// a fight, an infiltration or a netrun starting puts the controls in front of you
watch(() => mode.value.id, (now, before) => {
  if (!isPhone()) return
  const action = (m: string) => m === 'combat' || m === 'netrun' || m.startsWith('stealth')
  if (action(now) && !action(before ?? '')) mtab.value = 'scene'
})

const planningThread = ref<string | null>(null)
/** Steps for new threads are worked out in the background: pick them up when they land (polls a few times, then stops). */
let stepPoll: ReturnType<typeof setTimeout> | null = null
watch(() => state.value?.threads.filter(t => t.status === 'open' && !t.steps?.length && !t.planFailed).length ?? 0, (n) => {
  if (!n || stepPoll || !currentId.value) return
  let tries = 0
  const tick = async () => {
    stepPoll = null
    if (!currentId.value || busy.value || thinking.value) { if (tries < 12) stepPoll = setTimeout(tick, 15000); return }
    tries++
    const id = currentId.value
    const localTurn = state.value?.turn
    const c = await $fetch<{ state: GameState }>(`/api/campaigns/${id}`).catch(() => null)
    // only if nothing happened locally meanwhile (the planner's own turns are newer than ours)
    if (c && currentId.value === id && state.value?.turn === localTurn && !busy.value) state.value = c.state
    const still = state.value?.threads.some(t => t.status === 'open' && !t.steps?.length && !t.planFailed)
    if (still && tries < 12) stepPoll = setTimeout(tick, 15000)
  }
  stepPoll = setTimeout(tick, 15000)
}, { immediate: true })
/** The GM works out steps and ways through a thread (~20–40 s). */
async function planSteps(threadId: string) {
  if (!currentId.value) return
  planningThread.value = threadId
  error.value = ''
  try {
    const r = await $fetch<{ state: GameState, events: GameEvent[] }>(`/api/campaigns/${currentId.value}/threads/${threadId}/plan`, { method: 'POST' })
    state.value = r.state
  }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { planningThread.value = null }
}

async function act(action: Action, narrate = false) {
  if (!currentId.value) return
  busy.value = true
  error.value = ''
  try {
    const r = await $fetch<{ state: GameState, turn: number, events: GameEvent[] }>(`/api/campaigns/${currentId.value}/action`, { method: 'POST', body: action })
    state.value = r.state
    log.value.push({ turn: r.turn, sceneNo: r.state.scene?.no ?? null, action, events: r.events, narration: [] })
    scrollDown()
    if (narrate) await narrateLatest()
  }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { busy.value = false }
}

async function narrateLatest(text?: string) {
  if (!currentId.value) return
  narrating.value = true
  error.value = ''
  startPolling()
  try {
    const r = await $fetch<{ turn: number, text: string }>(`/api/campaigns/${currentId.value}/narrate`, { method: 'POST', body: { playerText: text }, timeout: 600_000 })
    const entry = log.value.findLast(l => l.turn === r.turn)
    entry?.narration.push(r.text)
    scrollDown()
  }
  catch (e: any) {
    if (!e?.status && !e?.statusCode && currentId.value) { await open(currentId.value) } // dropped connection: reload what's there
    else error.value = `Narrator: ${e?.data?.statusMessage ?? e.message}`
  }
  finally { narrating.value = false; if (!thinking.value) stopPolling() }
}

async function undo() {
  if (!currentId.value || !confirm('Undo the last turn?')) return
  await $fetch(`/api/campaigns/${currentId.value}/undo`, { method: 'POST' })
  await open(currentId.value)
}

const ask = (likelihood: string) => act({ type: 'oracle.ask', question: question.value, likelihood }, autoNarrate.value).then(() => (question.value = ''))
const autoNarrate = ref(true)

/** Main loop: you describe, the GM decides the rolls, the engine rolls, the narrator describes. */
const showInspector = ref(false)
const focusedNpc = ref<string | null>(null)
/** Highlight someone in the NPC list / fight tracker and scroll to them. */
function focusNpc(id: string) {
  if (id === 'pc') return
  focusedNpc.value = id
  nextTick(() => document.getElementById(`npc-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  setTimeout(() => { if (focusedNpc.value === id) focusedNpc.value = null }, 4000)
}
/** Run a turn from a map menu choice: exact actions, still narrated and bookkept. */
async function menuTurn(choice: { text: string, actions?: Action[] }) {
  playerText.value = choice.text
  await gmTurn(choice.actions)
}
const cyberware = computed(() => Object.fromEntries((content.value?.npcs ?? []).map(n => [n.id, n.cyberware])))

// ---- live status: what the server is doing, and recovery when a phone drops the request ----
interface Progress { run: number, stage: string, detail: string, steps: string[], startedAt: number, at: number, doneAt?: number, error?: string, fromTurn: number }
const progress = ref<Progress | null>(null)
const now = ref(Date.now())
let poll: ReturnType<typeof setInterval> | null = null
let pending: AbortController | null = null
let sentAt = 0
const elapsed = computed(() => (progress.value ? Math.max(0, Math.round(((progress.value.doneAt ?? now.value) - progress.value.startedAt) / 1000)) : Math.round((now.value - sentAt) / 1000)))
async function checkProgress() {
  const id = currentId.value
  if (!id) return
  const r = await $fetch<{ progress: Progress | null }>(`/api/campaigns/${id}/progress`).catch(() => null)
  if (!r || currentId.value !== id) return
  // only this turn's run (not an older one)
  if (r.progress && r.progress.startedAt >= sentAt - 3000) progress.value = r.progress
  // the server finished but our request never came back (phone slept, Wi-Fi blinked): pick the result up ourselves
  if (pending && progress.value?.doneAt && Date.now() - progress.value.doneAt > 4000) await recover()
}
function startPolling() {
  stopPolling()
  sentAt = Date.now()
  progress.value = null
  poll = setInterval(() => { now.value = Date.now(); void checkProgress() }, 1200)
}
function stopPolling() { if (poll) clearInterval(poll); poll = null }
async function recover() {
  pending?.abort()
  pending = null
  const failed = progress.value?.error
  if (currentId.value) await open(currentId.value)
  thinking.value = false
  narrating.value = false
  stopPolling()
  if (failed) error.value = `GM: ${failed}`
}
onMounted(() => {
  // coming back to the tab/app while a turn was running: check straight away
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (thinking.value || narrating.value)) void checkProgress() })
})

async function gmTurn(chosen?: Action[]) {
  const text = playerText.value.trim()
  if (!text || !currentId.value || thinking.value) return
  playerText.value = ''
  thinking.value = true
  error.value = ''
  gmNote.value = null
  startPolling()
  const req = new AbortController()
  pending = req
  // show the player's line immediately
  log.value.push({ turn: -1, sceneNo: null, action: { type: 'player.act' }, events: [{ type: 'PlayerActed', text }], narration: [] })
  scrollDown()
  try {
    const r = await $fetch<{ state: GameState, entries: LogEntry[], gm: { assessment: string, failed: string[], planMs?: number }, narration: { text: string } | null }>(
      `/api/campaigns/${currentId.value}/turn`, { method: 'POST', body: { text, actions: chosen }, signal: req.signal, timeout: 600_000 })
    if (pending !== req) return // already recovered from the progress poll
    pending = null
    log.value = log.value.filter(l => l.turn !== -1)
    log.value.push(...r.entries)
    state.value = r.state
    gmNote.value = r.gm
    if (!session.value) session.value = (await $fetch<{ session: typeof session.value }>(`/api/campaigns/${currentId.value}`)).session
    const last = log.value.at(-1)
    if (r.narration && last && !last.narration.includes(r.narration.text)) last.narration.push(r.narration.text)
    scrollDown()
  }
  catch (e: any) {
    if (pending !== req) return // aborted by recovery
    // no answer at all (connection dropped): the turn may still be running on the server; wait for it and pick it up
    if (!e?.status && !e?.statusCode) {
      error.value = ''
      for (let i = 0; i < 300 && pending === req; i++) {
        await new Promise(r => setTimeout(r, 2000))
        await checkProgress()
        if (progress.value?.doneAt) { await recover(); return }
      }
    }
    pending = null
    log.value = log.value.filter(l => l.turn !== -1)
    playerText.value = text
    error.value = `GM: ${e?.data?.statusMessage ?? e.message}`
  }
  finally {
    if (pending === req || pending === null) { thinking.value = false; stopPolling() }
  }
}

/** Undo everything since (and including) your last action. */
async function undoTurn() {
  if (!currentId.value || !state.value) return
  const lastPlayer = log.value.findLast(l => l.events.some(e => e.type === 'PlayerActed'))
  const steps = lastPlayer ? state.value.turn - lastPlayer.turn + 1 : 1
  if (!confirm(`Undo your last action (${steps} engine step${steps > 1 ? 's' : ''})?`)) return
  for (let i = 0; i < steps; i++) await $fetch(`/api/campaigns/${currentId.value}/undo`, { method: 'POST' })
  await open(currentId.value)
}

function openScene() {
  if (!sceneTitle.value.trim()) return
  act({ type: 'scene.open', title: sceneTitle.value.trim(), intent: sceneIntent.value.trim() }, autoNarrate.value)
  sceneTitle.value = ''
  sceneIntent.value = ''
}
/** Close the scene; a blank summary is written by the GM from the scene's log. */
async function closeScene(chaosDelta: -1 | 0 | 1) {
  if (!currentId.value) return
  memoryBusy.value = sceneSummary.value.trim() ? 'closing scene…' : 'the GM is writing the scene summary…'
  error.value = ''
  try {
    await $fetch(`/api/campaigns/${currentId.value}/scenes/close`, { method: 'POST', body: { chaosDelta, summary: sceneSummary.value.trim() || undefined } })
    sceneSummary.value = ''
    await open(currentId.value)
  }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { memoryBusy.value = '' }
}

const sessionTurns = computed(() => session.value && state.value ? state.value.turn - session.value.startedTurn : 0)
async function startSession() {
  if (!currentId.value) return
  await $fetch(`/api/campaigns/${currentId.value}/sessions/start`, { method: 'POST', body: {} })
  await open(currentId.value)
}
async function endSession() {
  if (!currentId.value || !confirm('End this session? The GM will write a recap and update the story so far (~20–40 s).')) return
  memoryBusy.value = 'the GM is writing the session recap…'
  error.value = ''
  try {
    await $fetch(`/api/campaigns/${currentId.value}/sessions/end`, { method: 'POST' })
    await open(currentId.value)
    view.value = 'journal'
  }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { memoryBusy.value = '' }
}

function scrollDown() {
  nextTick(() => logEl.value?.scrollTo({ top: logEl.value.scrollHeight, behavior: 'smooth' }))
}


onMounted(async () => {
  health.value = await $fetch('/api/health').catch(() => null) as any
  // the model may still be loading (amber): keep the status dot current
  setInterval(async () => { health.value = (await $fetch('/api/health').catch(() => null) as any) ?? health.value }, 30_000)
  await loadContent()
  await loadCampaigns()
  const last = localStorage.getItem('campaign')
  if (last && campaigns.value.some(c => c.id === last)) await open(last)
})
</script>

<template>
  <div class="app" :class="`mode-${mode.id}`">
    <header class="top">
      <h1><span class="neon">NIGHT CITY</span> SOLO</h1>
      <div v-if="mode.label" class="modebadge mobileonly" :title="mode.detail">{{ mode.label }}</div>
      <button class="burger mobileonly" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">☰</button>
      <div class="hdr-more" :class="{ open: menuOpen }" @click="($event.target as HTMLElement).closest('button, a') && (menuOpen = false)">
      <div class="row">
        <select :value="currentId ?? ''" @change="open(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>— campaign —</option>
          <option v-for="c in campaigns" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <button title="new campaign" @click="showNew = !showNew">+ new</button>
        <button v-if="currentId" class="small" title="delete this campaign" @click="deleteCampaign">🗑</button>
      </div>
      <div v-if="state" class="row tabs">
        <button :class="{ on: view === 'play' }" @click="view = 'play'">Play</button>
        <button :class="{ on: view === 'world' }" @click="view = 'world'">World</button>
        <button :class="{ on: view === 'journal' }" @click="view = 'journal'">Journal</button>
      </div>
      <div v-if="mode.label" class="modebadge desktoponly" :title="mode.detail">{{ mode.label }} <span>{{ mode.detail }}</span></div>
      <div v-if="state" class="clocktime" :title="`${state.date}: closing a scene moves time on; resting wakes you in the morning`">{{ ({ morning: '🌅', day: '☀', evening: '🌆', night: '🌙' } as Record<string, string>)[state.time ?? 'day'] }} {{ state.time ?? 'day' }}</div>
      <div v-if="heatList.length" class="heat" :title="'Heat: who is looking for you. Lie low (rest) to cool it; a safehouse cools it faster.'">
        <span v-for="h in heatList" :key="h.who" :class="{ hot: h.value >= 7 }">🔥 {{ h.name }} {{ h.value }}</span>
      </div>
      <div class="status" :class="!health?.ollama.ok ? 'bad' : health?.ollama.loaded === false ? 'cold' : 'ok'" :title="health?.ollama.error ?? (health?.ollama.loaded === false ? 'the model is not loaded yet: the first GM call may take a few minutes while it loads' : health?.ollama.url)">
        ● {{ health?.ollama.model ?? 'ollama' }}<span v-if="health?.ollama.ok && health?.ollama.loaded === false" class="small"> (warming up)</span>
      </div>
      </div>
      <AppNav class="hdrnav" />
    </header>
    <div v-if="state?.pc.dead" class="flatline">
      <div><b>{{ state.pc.name }}</b> is dead{{ state.pc.killedBy ? `, killed by ${state.pc.killedBy}` : '' }}. The city doesn't stop: the threads, the people and the factions are all still out there.</div>
      <div v-if="state.fallen?.length" class="small dim">Remembered: {{ state.fallen.map(f => `${f.name} (${f.role}, ${f.date})`).join(' · ') }}</div>
      <NuxtLink class="next" :to="{ path: '/create', query: { campaign: currentId } }">Next edgerunner ▸</NuxtLink>
    </div>

    <!-- new campaign / world reveal -->
    <div v-if="showNew || building || reveal" class="overlay">
      <div class="panel stack newcamp">
        <template v-if="building">
          <h2>Building the world</h2>
          <p class="pulse">{{ building }}</p>
        </template>
        <template v-else-if="reveal">
          <h2>{{ reveal.name }}</h2>
          <template v-if="reveal.premise">
            <p class="prose">{{ reveal.premise }}</p>
            <div class="small"><span class="dim">You start:</span> {{ reveal.opening }}</div>
            <div class="small"><span class="dim">Threads you know about:</span> {{ reveal.threads.join(' · ') }}</div>
            <div class="small"><span class="dim">People you know:</span> {{ reveal.people.join(' · ') || '—' }}</div>
            <div class="dim small">More threads, the big bad and everyone's secrets are hidden. Peek in the World tab with “GM spoilers”.</div>
          </template>
          <div v-if="error" class="error small">{{ error }}</div>
          <div class="row">
            <button class="primary" :disabled="!reveal.premise" @click="reveal = null; view = 'play'">Play</button>
            <button title="discard and generate a new world" @click="reroll">Reroll</button>
            <button v-if="!reveal.premise" @click="reveal = null">Close</button>
          </div>
        </template>
        <template v-else>
          <h2>New campaign</h2>
          <input v-model="newCampaign" placeholder="campaign name" @keyup.enter="create">
          <textarea v-model="newPitch" rows="3" placeholder="optional pitch for the GM: themes, tone, a hook (e.g. 'a missing courier, a stolen prototype implant, noir')" />
          <label class="small"><input v-model="makeCharacter" type="checkbox"> make my own character (role, stats, skills, lifepath); otherwise you play Nyx</label>
          <label class="small"><input v-model="buildWorld" type="checkbox"> GM builds the world (plot, big bad, side threads, people, places), ~1–2 min</label>
          <div class="row"><button class="primary" :disabled="!newCampaign.trim()" @click="create">Create</button><button @click="showNew = false">Cancel</button></div>
        </template>
      </div>
    </div>

    <ContextInspector v-if="showInspector && currentId" :campaign-id="currentId" @close="showInspector = false" />

    <main v-if="state && view === 'world' && currentId" class="journalwrap">
      <WorldView ref="worldRef" :campaign-id="currentId" :busy="busy || thinking" :in-combat="!!state.combat" @act="(a) => act(a)" @travel="travel" />
    </main>

    <main v-else-if="state && view === 'journal' && currentId" class="journalwrap">
      <JournalView :campaign-id="currentId" @changed="open(currentId)" />
    </main>

    <main v-else-if="state" class="grid" :class="`m-${mtab}`">
      <!-- left: character + scene + manual tools -->
      <section class="stack col-left">
        <CharacterPanel data-m="me" :pc="state.pc" :busy="busy" :campaign="currentId ?? ''" @act="act($event)" />
        <CollapsiblePanel id="scene" title="Scene" data-m="scene">
          <template #summary>
            <span v-if="state.scene" class="sumtext">#{{ state.scene.no }} {{ state.scene.title }}</span>
          </template>
          <div class="sline small">
            <template v-if="session">
              <span><b>Session {{ session.no }}</b> <span class="dim">· {{ sessionTurns }} turns</span></span>
              <button class="mini" :disabled="!!memoryBusy || thinking" @click="endSession">end session</button>
            </template>
            <template v-else>
              <span class="dim">No session running</span>
              <button class="mini primary" @click="startSession">start session</button>
            </template>
          </div>
          <details v-if="memory.previously && sessionTurns < 3" open class="prev">
            <summary class="small dim">Previously…</summary>
            <p>{{ memory.previously }}</p>
          </details>
          <div v-if="memoryBusy" class="small dim pulse">{{ memoryBusy }}</div>

          <template v-if="state.scene">
            <div class="scenebox">
              <div><b>{{ state.scene.title }}</b></div>
              <div v-if="state.scene.intent" class="dim small">goal: {{ state.scene.intent }}</div>
              <div v-if="here" class="small">📍 {{ here.name }} <span class="dim">{{ here.district }}</span><span v-if="here.safe" class="safetag"> ⌂ safehouse</span></div>
              <div class="small warnline">⚠ {{ state.scene.complication }}</div>
              <div v-if="state.scene.altered" class="small neon">↯ {{ state.scene.altered }}</div>
            </div>
            <div class="row">
              <button v-if="!state.combat && state.stealth?.status !== 'active'" class="mini" :disabled="busy || thinking || !!memoryBusy" title="the GM plans a stealth infiltration of this place" @click="sneakIn">🕶 sneak in…</button>
              <button v-if="here && !state.combat" class="mini" :disabled="busy || thinking" :title="here.safe ? 'this place is no longer safe' : 'a place where you can lie low, rest and plan'" @click="toggleSafehouse">{{ here.safe ? 'unmark safehouse' : '⌂ mark as safehouse' }}</button>
              <select v-if="here && !state.combat" class="mini vendorsel" :value="here.vendor ?? ''" :disabled="busy || thinking" title="who sells things here" @change="setVendor((($event.target as HTMLSelectElement).value || null) as any)">
                <option value="">🛒 no vendor</option>
                <option value="general">🛒 gear for sale</option>
                <option value="gunshop">🛒 gun shop</option>
                <option value="blackmarket">🛒 black market</option>
                <option value="ripperdoc">🛒 ripperdoc</option>
                <option value="both">🛒 gear + ripperdoc</option>
              </select>
            </div>
            <details class="closer">
              <summary class="small dim">close scene…</summary>
              <textarea v-model="sceneSummary" rows="2" placeholder="summary (leave blank and the GM writes it)" />
              <div class="row small">
                <span class="dim">how did it go?</span>
                <button class="mini" :disabled="busy || !!memoryBusy" title="you were in control: chaos −1" @click="closeScene(-1)">in control</button>
                <button class="mini" :disabled="busy || !!memoryBusy" title="chaos unchanged" @click="closeScene(0)">so-so</button>
                <button class="mini" :disabled="busy || !!memoryBusy" title="things got out of hand: chaos +1" @click="closeScene(1)">out of hand</button>
              </div>
            </details>
          </template>
          <template v-else>
            <input v-model="sceneTitle" placeholder="scene title (e.g. Meet Rogue at the Afterlife)">
            <input v-model="sceneIntent" placeholder="what are you trying to do?" @keyup.enter="openScene">
            <button class="primary" :disabled="busy" @click="openScene">Set the scene</button>
          </template>
          <div class="dim small">chaos <b class="neon">{{ state.chaos }}</b>/9 · turn {{ state.turn }}</div>
        </CollapsiblePanel>

        <CollapsiblePanel id="manual" title="Manual tools" :open="false" data-m="people">
          <template #summary><span class="dim small sumtext">oracle · focus · GM moves · dice</span></template>
          <h2>Oracle</h2>
          <select :value="state.settings?.oracle" :disabled="busy" @change="act({ type: 'settings.set', oracle: ($event.target as HTMLSelectElement).value })">
            <option v-for="o in content?.oracles" :key="o.id" :value="o.id">{{ o.name }} ({{ o.pack }})</option>
          </select>
          <input v-model="question" placeholder="yes/no question…">
          <div class="row">
            <button v-for="l in currentOracle?.likelihoods" :key="l.id" :disabled="busy" @click="ask(l.id)">{{ l.label }}</button>
            <button :disabled="busy" @click="act({ type: 'oracle.how', question }, autoNarrate)">How?</button>
          </div>
          <div class="row">
            <button :disabled="busy" @click="act({ type: 'oracle.focus', table: 'action' }, autoNarrate)">Action</button>
            <button :disabled="busy" @click="act({ type: 'oracle.focus', table: 'detail' }, autoNarrate)">Detail</button>
            <button :disabled="busy" @click="act({ type: 'oracle.focus', table: 'topic' }, autoNarrate)">Topic</button>
          </div>
          <h2>GM</h2>
          <div class="row">
            <button :disabled="busy" @click="act({ type: 'gm.move', kind: 'pacing' }, autoNarrate)">Pacing move</button>
            <button :disabled="busy" @click="act({ type: 'gm.move', kind: 'failure' }, autoNarrate)">Failure move</button>
            <button :disabled="busy" @click="act({ type: 'random.event' }, autoNarrate)">Random event</button>
          </div>
          <div class="row">
            <input v-model="diceExpr" style="width: 90px" @keyup.enter="act({ type: 'dice.roll', expr: diceExpr })">
            <button :disabled="busy" @click="act({ type: 'dice.roll', expr: diceExpr })">Roll</button>
            <button :disabled="busy" @click="act({ type: 'dice.roll', expr: '1d10', label: 'd10' })">d10</button>
          </div>
          <label class="dim small"><input v-model="autoNarrate" type="checkbox"> auto-narrate</label>
        </CollapsiblePanel>
      </section>

      <!-- map: beside the log on wide screens, above it otherwise -->
      <section v-if="state.scene" class="col-map">
        <GridMap :state="state" :busy="busy || thinking || !!memoryBusy" :cyberware="cyberware" @draw="drawMap" @act="(a) => act(a, a.type !== 'token.move' && autoNarrate)" @turn="menuTurn" @focus="focusNpc" />
      </section>

      <!-- log -->
      <section class="panel logpanel col-log">
        <div ref="logEl" class="log">
          <div v-for="entry in log" :key="entry.turn" class="entry">
            <RollCard v-for="(e, i) in entry.events" :key="i" :e="e" :state="state" :turn="entry.turn">
              <template v-if="e.type === 'TableRolled'">
                <button v-for="sp in e.spawns" :key="sp.template" class="spawn" :disabled="busy" @click="act({ type: 'npc.spawn', template: sp.template, count: sp.count })">
                  spawn {{ sp.count }}× {{ npcName(sp.template) }}
                </button>
              </template>
            </RollCard>
            <p v-for="(n, i) in entry.narration" :key="'n' + i" class="narration">{{ n }}</p>
          </div>
        </div>
        <div v-if="thinking || narrating" class="livestatus">
          <div v-for="(st, i) in (progress?.steps ?? []).slice(-2)" :key="i" class="done">✓ {{ st }}</div>
          <div class="now pulse">{{ progress?.detail ?? (thinking ? 'sending your move to the GM…' : 'the narrator is writing…') }}<span class="secs">{{ elapsed }}s</span></div>
        </div>
        <div v-if="gmNote && !thinking" class="gmnote small">
          <span class="dim">GM:</span> {{ gmNote.assessment }}
          <span v-if="gmNote.planMs" class="dim">· {{ (gmNote.planMs / 1000).toFixed(1) }}s</span>
          <span v-if="gmNote.failed.length" class="warn" :title="gmNote.failed.join('\n')"> · {{ gmNote.failed.length }} roll(s) rejected</span>
          <button class="mini inspect" title="what each LLM call saw this turn" @click="showInspector = true">🔍 context</button>
        </div>
        <div class="row composer">
          <textarea v-model="playerText" rows="2" style="flex: 1; resize: vertical" placeholder="What do you do? (Enter to act · Shift+Enter for a new line)" :disabled="thinking"
            @keydown.enter.exact.prevent="gmTurn()" />
          <div class="stack" style="gap: 4px">
            <button class="primary" :disabled="thinking || !playerText.trim()" @click="gmTurn()">Act</button>
            <button class="small" :disabled="narrating || thinking || !log.length" title="ask the narrator to describe the latest turn again" @click="narrateLatest()">↻ re-narrate</button>
          </div>
          <div class="stack" style="gap: 4px">
            <button class="small" :disabled="busy || thinking || state.turn === 0" title="undo your last action and everything it rolled" @click="undoTurn">undo turn</button>
            <button :disabled="busy || thinking || state.turn === 0" class="small" title="undo only the last engine step (one roll or change)" @click="undo">step back</button>
          </div>
        </div>
        <div v-if="error" class="error">{{ error }}</div>
      </section>

      <!-- right: fight + threads + npcs + compendium -->
      <section class="stack col-right">
        <StealthPanel data-m="scene" v-if="state.stealth && (state.stealth.status === 'active' || !state.combat)" :state="state" :busy="busy || thinking" @turn="menuTurn" />
        <CombatPanel data-m="scene" v-if="state.combat" :state="state" :busy="busy || thinking" :focused="focusedNpc" @act="act($event, autoNarrate)" />
        <NetPanel data-m="scene" v-if="state.netrun?.status === 'active' || !state.combat" :state="state" :busy="busy || thinking" @turn="menuTurn" />
        <CrewPanel data-m="me" :state="state" :busy="busy || thinking" :templates="content?.npcs ?? []" @act="act($event, false)" @turn="menuTurn" />
        <GigPanel data-m="jobs" v-if="!state.combat && state.stealth?.status !== 'active'" :state="state" :busy="busy || thinking" @act="act($event, false)" @turn="menuTurn" />
        <ThreadsPanel data-m="jobs" :state="state" :busy="busy || thinking" :planning="planningThread" @turn="menuTurn" @act="act($event, false)" @plan="planSteps" />
        <CollapsiblePanel id="npcs" title="People" data-m="people">
          <template #summary><span class="dim small sumtext">{{ state.npcs.filter(x => x.status !== 'dead').length }}</span></template>
          <div v-for="n in state.npcs.filter(x => x.status !== 'dead')" :id="`npc-${n.id}`" :key="n.id" class="item" :class="[n.tier, { focused: focusedNpc === n.id }]">
            <div class="small">{{ n.name }} <span class="dim">{{ n.templateId ? n.tier : n.role }}</span><span v-if="n.ally" class="allytag"> · crew</span>
              <template v-if="!n.hostile && n.status === 'active' && ['friendly', 'allied'].includes(n.attitude ?? '') && !state.combat && n.lastCalled !== state.date">
                <button class="mini recruit" :disabled="busy || thinking" title="call them: they might know something that makes a thread's current step easier (once a day)" @click="menuTurn({ text: `I call ${n.name} and ask what they know.`, actions: [{ type: 'contact.call', id: n.id, ask: 'info' }] })">ask</button>
                <button class="mini recruit" :disabled="busy || thinking" title="ask a favour: police heat −2, but a friend will want it back (once a day)" @click="menuTurn({ text: `I call ${n.name} and ask for a favour.`, actions: [{ type: 'contact.call', id: n.id, ask: 'favor' }] })">favour</button>
              </template>
              <button v-if="!n.ally && !n.hostile && n.status === 'active' && ['friendly', 'allied'].includes(n.attitude ?? '') && !state.combat" class="mini recruit" :disabled="busy || thinking" title="ask them to come along and watch your back" @click="menuTurn({ text: `I ask ${n.name} to come along and watch my back.`, actions: [{ type: 'crew.recruit', id: n.id }] })">recruit</button>
            </div>
            <div v-if="n.maxHp" class="hp npchp"><div class="bar" :style="{ width: `${100 * (n.hp ?? 0) / n.maxHp}%` }" /><span>{{ n.hp }}/{{ n.maxHp }}</span></div>
            <div v-for="(note, i) in n.notes.slice(-2)" :key="i" class="dim small">· {{ note }}</div>
          </div>
          <div v-if="!state.npcs.some(x => x.status !== 'dead')" class="dim small">Nobody yet.</div>
          <details class="adder">
            <summary class="small dim">+ add person</summary>
            <div class="row">
              <input v-model="newNpc" placeholder="name" style="flex: 1">
              <input v-model="newNpcRole" placeholder="role" style="width: 90px" @keyup.enter="act({ type: 'npc.add', name: newNpc, role: newNpcRole || undefined }); newNpc = ''; newNpcRole = ''">
            </div>
          </details>
        </CollapsiblePanel>
        <ShopPanel data-m="me" v-if="shop.general || shop.ripperdoc" :state="state" :items="content?.items ?? []" :access="shop" :busy="busy || thinking" @act="act($event, false)" />
      </section>
    </main>

    <main v-else class="empty dim">Create or pick a campaign to jack in.</main>

    <!-- phones: what the GM is doing, on any tab -->
    <div v-if="(thinking || narrating) && mtab !== 'story'" class="livepill mobileonly" @click="mtab = 'story'; scrollTop()">
      <span class="pulse">{{ progress?.detail ?? 'the GM is working…' }}</span> <span class="secs">{{ elapsed }}s</span>
    </div>
    <!-- phones: one thing at a time -->
    <nav v-if="state && view === 'play'" class="mtabs mobileonly">
      <button v-for="t in MTABS" :key="t.id" :class="{ on: mtab === t.id, alert: t.id === 'scene' && ['combat', 'dying', 'netrun'].includes(mode.id) || (t.id === 'scene' && mode.id.startsWith('stealth')) }" @click="mtab = t.id; scrollTop()">
        <span class="ic">{{ t.icon }}</span><span>{{ t.label }}</span>
      </button>
    </nav>
    <AppFooter />
  </div>
</template>

<style scoped>
.app { display: flex; flex-direction: column; height: 100vh; }
.top { display: flex; align-items: center; gap: 16px; padding: 10px 16px; border-bottom: 1px solid var(--line); }
.top h1 { font-size: 16px; margin-right: auto; }
.neon { color: var(--neon); }
.status.ok { color: var(--green); }
.status.bad { color: var(--red); }
.grid {
  flex: 1; display: grid; gap: 12px; padding: 12px; min-height: 0;
  grid-template-columns: 300px minmax(0, 1fr) 330px;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-areas: "left map right" "left log right";
}
.col-left { grid-area: left; }
.col-map { grid-area: map; }
.col-log { grid-area: log; }
.col-right { grid-area: right; }
/* wide screens: the map gets its own column next to the log, with bigger cells */
@media (min-width: 1600px) {
  .grid {
    grid-template-columns: 300px minmax(520px, 1fr) auto 320px;
    grid-template-rows: minmax(0, 1fr);
    grid-template-areas: "left log map right";
  }
  .col-map { --map-cell: clamp(20px, 1.5vw, 30px); max-width: 46vw; align-self: start; max-height: 100%; overflow: auto; }
}
/* narrow screens: one column, page scrolls */
@media (max-width: 1100px) {
  .app { height: auto; min-height: 100vh; }
  .grid { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto; grid-template-areas: "map" "log" "left" "right"; }
  .col-log { min-height: 70vh; }
  .grid > section { overflow: visible; }
}
.grid > section { min-height: 0; overflow-y: auto; }
.logpanel { display: flex; flex-direction: column; min-height: 0; }
.log { flex: 1; overflow-y: auto; padding-right: 6px; }
.entry { margin-bottom: 10px; }
.event { color: var(--cyan); font-size: 13px; }
.event.SceneOpened, .event.SceneClosed { color: var(--neon); margin-top: 8px; }
.event.JokerDrawn, .event.RandomEvent { color: var(--red); }
.turn { color: var(--dim); display: inline-block; min-width: 2.5em; }
.narration { font-family: Georgia, serif; font-size: 15px; line-height: 1.55; white-space: pre-wrap; margin: 6px 0 6px 2.5em; }
.composer { border-top: 1px solid var(--line); padding-top: 10px; }
.error { color: var(--red); margin-top: 6px; }
.item { border-left: 2px solid var(--line); padding-left: 8px; }
.item.lieutenant { border-left-color: var(--cyan); }
.item.focused { background: #2a2a10; outline: 1px solid var(--neon); transition: background .3s; }
.item.miniboss { border-left-color: var(--neon); }
.item.boss { border-left-color: var(--red); }
.hp { position: relative; height: 14px; background: #1a1f2b; border-radius: 3px; font-size: 11px; margin-top: 2px; }
.hp .bar { position: absolute; inset: 0 auto 0 0; background: #6b1f2e; border-radius: 3px; }
.hp span { position: relative; padding-left: 6px; }
.gmnote { padding: 4px 2px; }
/* ---- modes: a badge, a coloured header line and a faint wash of colour ---- */
.app { --mode: transparent; background: radial-gradient(ellipse 90% 60% at 50% -10%, color-mix(in srgb, var(--mode) 9%, transparent), transparent 70%), var(--bg); transition: background .6s; }
.app .top { border-bottom: 2px solid color-mix(in srgb, var(--mode) 70%, var(--line)); transition: border-color .6s; }
.app.mode-combat { --mode: var(--red); }
.app.mode-dying { --mode: var(--red); animation: dying 1.8s ease-in-out infinite; }
.app.mode-stealth-calm { --mode: #6f7cff; }
.app.mode-stealth-suspicious { --mode: var(--amber); }
.app.mode-stealth-alarmed { --mode: #ff6a3d; }
.app.mode-safehouse { --mode: var(--green); }
.app.mode-netrun { --mode: var(--cyan); }
.app.mode-dead { --mode: #8a93a8; filter: saturate(.6); }
.flatline { margin: 10px 16px 0; padding: 10px 14px; border: 1px solid var(--danger); border-radius: 6px; background: color-mix(in srgb, var(--danger) 10%, var(--panel)); display: flex; flex-direction: column; gap: 6px; }
.flatline .next { align-self: flex-start; padding: 4px 12px; border-radius: 4px; background: var(--accent); color: var(--bg); font-weight: 700; text-decoration: none; }
.app:not(.mode-explore):not(.mode-none) :deep(.panel) { border-color: color-mix(in srgb, var(--mode) 22%, var(--line)); }
@keyframes dying { 50% { background-color: #1a0a0f; } }
.modebadge { font-size: 12px; font-weight: 700; letter-spacing: .08em; padding: 3px 10px; border-radius: 4px; border: 1px solid var(--mode); color: var(--mode); background: color-mix(in srgb, var(--mode) 12%, transparent); white-space: nowrap; }
.modebadge span { font-weight: 400; letter-spacing: 0; color: var(--text); margin-left: 4px; }
.safetag { color: var(--green); }
.vendorsel { padding: 1px 4px; font-size: 12px; }
.allytag { color: var(--success); }
.mobileonly { display: none; }
.hdr-more { display: contents; }
@media (max-width: 760px) {
  .mobileonly { display: revert; }
  .desktoponly { display: none !important; }
  .app { height: 100dvh; }
  .top { gap: 6px 8px; padding: 8px 10px; flex-wrap: wrap; position: relative; }
  .top h1 { flex: 1; }
  .hdrnav { order: 10; width: 100%; }
  .hdrnav :deep(a) { flex: 1; text-align: center; padding: 3px 6px; }
  .top h1 { font-size: 14px; white-space: nowrap; }
  .top .modebadge { font-size: 11px; padding: 2px 6px; }
  .burger { padding: 4px 10px; font-size: 16px; }
  .hdr-more { display: none; }
  .hdr-more.open { display: flex; flex-direction: column; align-items: stretch; gap: 8px; position: absolute; top: 100%; left: 0; right: 0; z-index: 30; background: var(--panel); border-bottom: 1px solid var(--line); padding: 10px; }
  .hdr-more.open .row, .hdr-more.open :deep(.appnav) { flex-wrap: wrap; }
  .hdr-more.open select { flex: 1; min-width: 0; }
  .grid { display: block !important; padding: 8px !important; overflow-y: auto; flex: 1; min-height: 0; }
  .grid > section { display: flex; flex-direction: column; gap: 8px; max-width: none !important; }
  .grid :deep([data-m]) { display: none; }
  .grid.m-me :deep([data-m~="me"]), .grid.m-scene :deep([data-m~="scene"]), .grid.m-jobs :deep([data-m~="jobs"]), .grid.m-people :deep([data-m~="people"]) { display: flex; }
  .grid:not(.m-story) .col-log { display: none; }
  .grid:not(.m-scene) .col-map { display: none; }
  .grid.m-story { overflow: hidden; display: flex !important; flex-direction: column; }
  .grid.m-story .col-left, .grid.m-story .col-right, .grid.m-story .col-map { display: none; }
  .grid.m-story .col-log { flex: 1; min-height: 0; height: 100%; padding: 8px; }
  .col-map { --map-cell: min(26px, calc((100vw - 40px) / 16)) !important; max-width: 100% !important; overflow-x: auto; }
  .mtabs { display: flex; border-top: 1px solid var(--line); background: var(--panel); padding-bottom: env(safe-area-inset-bottom); }
  .mtabs button { flex: 1; border: 0; border-radius: 0; background: none; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 6px 0 8px; font-size: 11px; color: var(--dim); }
  .mtabs button .ic { font-size: 17px; }
  .mtabs button.on { color: var(--accent); }
  .mtabs button.alert:not(.on) { color: var(--mode); }
  .flatline { margin: 8px; }
  .composer { flex-wrap: wrap; gap: 6px; padding-top: 6px; }
  .composer textarea { flex: 1 1 100% !important; font-size: 16px; min-height: 60px; }
  .composer > .stack { flex-direction: row !important; flex: 1 1 auto; }
  .composer .primary { flex: 1; padding: 8px; font-size: 15px; }
  .narration { margin-left: 0; font-size: 16px; }
  .gmnote { font-size: 12px; }
}
.livestatus { padding: 6px 2px; border-top: 1px solid var(--line); font-size: 13px; display: flex; flex-direction: column; gap: 2px; }
.livestatus .done, .livestatus .now { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.livestatus .done { color: var(--faint); font-size: 12px; }
.livestatus .now { color: var(--info); }
.livestatus .secs, .livepill .secs { color: var(--faint); margin-left: 8px; font-size: 11px; }
.livepill { padding: 6px 12px; font-size: 12px; color: var(--info); background: var(--panel); border-top: 1px solid var(--line); cursor: pointer; }
.status.cold { color: var(--warn); }
.clocktime { font-size: 12px; color: var(--dim); white-space: nowrap; }
.heat { display: flex; gap: 8px; font-size: 12px; color: var(--warn); white-space: nowrap; }
.heat .hot { color: var(--danger); font-weight: 700; }
.recruit { margin-left: 6px; padding: 0 6px; font-size: 11px; }
.sumtext { margin-left: 4px; text-transform: none; letter-spacing: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; }
.sline { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.scenebox { display: flex; flex-direction: column; gap: 2px; border-left: 2px solid var(--line); padding-left: 8px; }
.warnline { color: var(--amber); }
.closer summary, .adder summary { cursor: pointer; }
.closer[open], .adder[open] { display: flex; flex-direction: column; gap: 6px; }
.mini { padding: 2px 8px; font-size: 12px; }
.compwrap :deep(.cbody > .panel) { border: 0; padding: 0; background: none; }
.npchp .bar { background: #5a2230 !important; }
.npchp span { color: var(--text); }
.gmnote .inspect { margin-left: 8px; padding: 0 6px; font-size: 11px; }
.tabs button.on { border-color: var(--neon); color: var(--neon); }
.maplab { color: var(--dim); font-size: 12px; text-decoration: none; border: 1px solid var(--line); border-radius: 4px; padding: 4px 8px; }
.maplab:hover { color: var(--neon); border-color: var(--neon); }
.overlay { position: fixed; inset: 0; background: #000a; display: grid; place-items: center; z-index: 10; }
.newcamp { width: min(620px, 92vw); max-height: 90vh; overflow-y: auto; }
.newcamp .prose { font-family: Georgia, serif; line-height: 1.5; margin: 0; }
.error.small { font-size: 12px; }
.journalwrap { flex: 1; min-height: 0; display: flex; }
.sessionbar .sline { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.prev p { font-family: Georgia, serif; font-size: 13px; line-height: 1.45; margin: 4px 0 0; }
.prev summary { cursor: pointer; }
.warn { color: var(--red); }
.manual summary { cursor: pointer; list-style: none; }
.manual[open] summary { margin-bottom: 8px; }
.pulse { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .4; } }
.spawn { margin-left: 8px; padding: 0 6px; font-size: 11px; border-color: var(--red); color: var(--red); }
.event.TableRolled { color: #9fd8ff; }
.event.OracleAsked { color: var(--cyan); }
.event.NpcSpawned { color: var(--red); }
.small { font-size: 12px; }
.empty { display: grid; place-items: center; flex: 1; }
</style>
