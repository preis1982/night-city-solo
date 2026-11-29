<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { describeEvent } from '~~/engine/describe'
import type { GameEvent, GameState, Scene } from '~~/engine/types'

interface LogEntry { turn: number, sceneNo: number | null, action: { type: string }, events: GameEvent[], narration: string[] }
interface SessionGroup {
  no: number, title: string, recap: string, startedTurn: number, endedTurn: number | null
  startedAt: string, endedAt: string | null, open: boolean, scenes: Scene[], log: LogEntry[]
}
interface Journal { id: string, name: string, story: string, state: GameState, sessions: SessionGroup[], unsorted: { scenes: Scene[], log: LogEntry[] } | null }

const props = defineProps<{ campaignId: string }>()
const emit = defineEmits<{ changed: [] }>()

const j = ref<Journal | null>(null)
const busy = ref('')
const error = ref('')
const openLogs = reactive<Record<string, boolean>>({})
const narrationOnly = ref(true)
const editing = reactive<Record<string, string | undefined>>({})

async function load() {
  j.value = await $fetch<Journal>(`/api/campaigns/${props.campaignId}/journal`)
}
watch(() => props.campaignId, load, { immediate: true })

async function run(label: string, fn: () => Promise<unknown>) {
  busy.value = label
  error.value = ''
  try { await fn(); await load(); emit('changed') }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { busy.value = '' }
}

const saveStory = () => run('story', () => $fetch(`/api/campaigns/${props.campaignId}/story`, { method: 'PUT', body: { story: editing.story ?? '' } }).then(() => (editing.story = undefined)))
const saveSession = (s: SessionGroup) => run(`s${s.no}`, () => $fetch(`/api/campaigns/${props.campaignId}/sessions/${s.no}`, { method: 'PATCH', body: { title: editing[`t${s.no}`] ?? s.title, recap: editing[`r${s.no}`] ?? s.recap } })
  .then(() => { editing[`t${s.no}`] = undefined; editing[`r${s.no}`] = undefined }))
const saveScene = (sc: Scene) => run(`sc${sc.no}`, () => $fetch(`/api/campaigns/${props.campaignId}/action`, { method: 'POST', body: { type: 'scene.summarize', no: sc.no, summary: editing[`sc${sc.no}`] ?? '' } satisfies Action })
  .then(() => (editing[`sc${sc.no}`] = undefined)))
const rewriteScene = (sc: Scene) => run(`sc${sc.no}`, () => $fetch(`/api/campaigns/${props.campaignId}/scenes/${sc.no}/summarize`, { method: 'POST' }))
const endSession = () => run('end', () => $fetch(`/api/campaigns/${props.campaignId}/sessions/end`, { method: 'POST' }))

const fmtDate = (d: string | null) => d ? new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''
const sessionsNewestFirst = computed(() => [...(j.value?.sessions ?? [])].reverse())
const visible = (log: LogEntry[]) => narrationOnly.value
  ? log.filter(t => t.narration.length || t.events.some(e => ['PlayerActed', 'SceneOpened', 'CombatStarted', 'CombatEnded'].includes(e.type)))
  : log

/** Plain Markdown export of the whole campaign, newest session last. */
function exportMarkdown() {
  if (!j.value) return
  const out: string[] = [`# ${j.value.name}`, '', '## Story so far', '', j.value.story || '_(not written yet)_', '']
  const dump = (title: string, scenes: Scene[], log: LogEntry[], recap?: string) => {
    out.push(`## ${title}`, '')
    if (recap) out.push(`> ${recap.replace(/\n/g, '\n> ')}`, '')
    for (const sc of scenes) out.push(`- **Scene ${sc.no}: ${sc.title}** — ${sc.summary || '_no summary_'}`)
    if (scenes.length) out.push('')
    for (const t of log) {
      for (const e of t.events) {
        if (e.type === 'PlayerActed') out.push(`**▶ ${e.text}**`, '')
        else if (e.type !== 'TurnStarted' && e.type !== 'DeckShuffled' && e.type !== 'ThreadPlanned') out.push(`- _${describeEvent(e, j.value!.state)}_`)
      }
      for (const n of t.narration) out.push('', n, '')
    }
  }
  if (j.value.unsorted) dump('Before sessions', j.value.unsorted.scenes, j.value.unsorted.log)
  for (const s of j.value.sessions) dump(`Session ${s.no}${s.title ? `: ${s.title}` : ''}`, s.scenes, s.log, s.recap)
  const blob = new Blob([out.join('\n')], { type: 'text/markdown' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${j.value.name.replace(/[^\w-]+/g, '_')}.md`
  a.click()
  URL.revokeObjectURL(a.href)
}
</script>

<template>
  <div v-if="j" class="journal">
    <div class="jhead">
      <h1>{{ j.name }}</h1>
      <span class="dim">{{ j.sessions.length }} session{{ j.sessions.length === 1 ? '' : 's' }} · {{ j.state.scenes.length + (j.state.scene ? 1 : 0) }} scenes · in-game {{ j.state.date }}</span>
      <span style="flex: 1" />
      <label class="dim small"><input v-model="narrationOnly" type="checkbox"> story view (hide dice)</label>
      <button class="small" @click="exportMarkdown">Export .md</button>
    </div>
    <div v-if="error" class="error">{{ error }}</div>

    <!-- story so far -->
    <section class="panel story">
      <div class="line"><h2>Story so far</h2>
        <button v-if="editing.story === undefined" class="mini" @click="editing.story = j.story">edit</button>
      </div>
      <template v-if="editing.story !== undefined">
        <textarea v-model="editing.story" rows="6" />
        <div class="row"><button class="mini" @click="editing.story = undefined">cancel</button><button class="mini primary" :disabled="!!busy" @click="saveStory">save</button></div>
      </template>
      <p v-else-if="j.story" class="prose">{{ j.story }}</p>
      <p v-else class="dim">Written automatically when you end your first session.</p>
    </section>

    <!-- sessions -->
    <section v-for="s in sessionsNewestFirst" :key="s.no" class="panel session" :class="{ open: s.open }">
      <div class="line">
        <h2 class="stitle">
          Session {{ s.no }}<template v-if="s.title">: <span class="neon">{{ s.title }}</span></template>
          <span v-if="s.open" class="live">● in progress</span>
        </h2>
        <span class="dim small">{{ fmtDate(s.startedAt) }}<template v-if="s.endedAt"> → {{ fmtDate(s.endedAt) }}</template> · {{ s.log.length }} turns</span>
      </div>

      <div v-if="s.open" class="row">
        <span class="dim small">The recap and story are written when the session ends (~20–40 s).</span>
        <button class="mini primary" :disabled="!!busy" @click="endSession">{{ busy === 'end' ? 'writing recap…' : 'End session' }}</button>
      </div>

      <!-- recap -->
      <template v-if="editing[`r${s.no}`] !== undefined">
        <input v-model="editing[`t${s.no}`]" placeholder="title">
        <textarea v-model="editing[`r${s.no}`]" rows="5" />
        <div class="row"><button class="mini" @click="editing[`r${s.no}`] = undefined">cancel</button><button class="mini primary" :disabled="!!busy" @click="saveSession(s)">save</button></div>
      </template>
      <div v-else-if="s.recap" class="recap">
        <p class="prose">{{ s.recap }}</p>
        <button class="mini" @click="editing[`r${s.no}`] = s.recap; editing[`t${s.no}`] = s.title">edit recap</button>
      </div>

      <!-- scenes -->
      <div v-if="s.scenes.length" class="scenes">
        <div v-for="sc in s.scenes" :key="sc.no" class="scene">
          <div class="line">
            <b>Scene {{ sc.no }}: {{ sc.title }}</b>
            <span class="row">
              <button v-if="editing[`sc${sc.no}`] === undefined" class="mini" @click="editing[`sc${sc.no}`] = sc.summary ?? ''">edit</button>
              <button class="mini" :disabled="!!busy" title="let the GM (re)write it from the log" @click="rewriteScene(sc)">{{ busy === `sc${sc.no}` ? '…' : 'rewrite' }}</button>
            </span>
          </div>
          <template v-if="editing[`sc${sc.no}`] !== undefined">
            <textarea v-model="editing[`sc${sc.no}`]" rows="3" />
            <div class="row"><button class="mini" @click="editing[`sc${sc.no}`] = undefined">cancel</button><button class="mini primary" :disabled="!!busy" @click="saveScene(sc)">save</button></div>
          </template>
          <p v-else class="small" :class="{ dim: !sc.summary }">{{ sc.summary || (sc.closedAtTurn ? 'No summary yet.' : 'Scene still open.') }}</p>
        </div>
      </div>

      <!-- full log -->
      <button class="mini" @click="openLogs[s.no] = !openLogs[s.no]">{{ openLogs[s.no] ? 'hide' : 'show' }} full log ({{ s.log.length }} turns)</button>
      <div v-if="openLogs[s.no]" class="fulllog">
        <div v-for="t in visible(s.log)" :key="t.turn">
          <template v-for="(e, i) in t.events" :key="i">
            <RollCard v-if="!narrationOnly || ['PlayerActed', 'SceneOpened', 'CombatStarted', 'CombatEnded'].includes(e.type)" :e="e" :state="j.state" :turn="t.turn" />
          </template>
          <p v-for="(n, i) in t.narration" :key="i" class="narration">{{ n }}</p>
        </div>
      </div>
    </section>

    <section v-if="j.unsorted" class="panel session">
      <h2>Before sessions</h2>
      <div v-for="sc in j.unsorted.scenes" :key="sc.no" class="scene small"><b>Scene {{ sc.no }}: {{ sc.title }}</b> — <span :class="{ dim: !sc.summary }">{{ sc.summary || 'no summary' }}</span></div>
      <button class="mini" @click="openLogs[0] = !openLogs[0]">{{ openLogs[0] ? 'hide' : 'show' }} full log ({{ j.unsorted.log.length }} turns)</button>
      <div v-if="openLogs[0]" class="fulllog">
        <div v-for="t in visible(j.unsorted.log)" :key="t.turn">
          <template v-for="(e, i) in t.events" :key="i">
            <RollCard v-if="!narrationOnly || ['PlayerActed', 'SceneOpened', 'CombatStarted', 'CombatEnded'].includes(e.type)" :e="e" :state="j.state" :turn="t.turn" />
          </template>
          <p v-for="(n, i) in t.narration" :key="i" class="narration">{{ n }}</p>
        </div>
      </div>
    </section>

    <p v-if="!j.sessions.length && !j.unsorted" class="dim">Nothing yet. Play a turn and your first session starts automatically.</p>
  </div>
  <div v-else class="dim journal">loading journal…</div>
</template>

<style scoped>
.journal { max-width: 900px; margin: 0 auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; overflow-y: auto; height: 100%; width: 100%; }
.jhead { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.jhead h1 { font-size: 20px; color: var(--neon); }
.line { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.panel { display: flex; flex-direction: column; gap: 8px; }
.story { border-color: #3a3410; }
.session.open { border-color: var(--neon); }
.stitle { font-size: 14px; text-transform: none; color: var(--text); letter-spacing: 0; margin: 0; }
.neon { color: var(--neon); }
.live { color: var(--green); font-size: 11px; margin-left: 8px; }
.prose { font-family: Georgia, serif; font-size: 15px; line-height: 1.55; margin: 0; white-space: pre-wrap; }
.recap { border-left: 3px solid var(--neon); padding-left: 10px; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.scenes { display: flex; flex-direction: column; gap: 8px; }
.scene { border-left: 2px solid var(--line); padding-left: 10px; }
.scene p { margin: 2px 0 0; }
.fulllog { border-top: 1px solid var(--line); padding-top: 8px; }
.narration { font-family: Georgia, serif; font-size: 15px; line-height: 1.55; white-space: pre-wrap; margin: 6px 0 10px 2.5em; }
.mini { padding: 1px 8px; font-size: 12px; align-self: flex-start; }
.small { font-size: 12px; }
.dim { color: var(--dim); }
.error { color: var(--red); }
h2 { margin: 0; }
</style>
