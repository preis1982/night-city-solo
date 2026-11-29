<script setup lang="ts">
import { buildLayout, type LayoutSpec } from '~~/engine/mapbuild'
import { createRng } from '~~/engine/rng'
import { createInitialState } from '~~/engine/state'
import type { GameState } from '~~/engine/types'

interface Lab { place: { name: string, district: string, description: string }, scene: string, people: { id: string, name: string, role: string, hostile: boolean }[], spec: LayoutSpec, ms?: number }

const hint = ref('')
const lab = ref<Lab | null>(null)
const seed = ref(1)
const busy = ref(false)
const error = ref('')
const notes = ref<string[]>([])

/** A throwaway game state so the normal map component can render the lab map. */
const state = computed<GameState | null>(() => {
  if (!lab.value) return null
  const s = createInitialState('map lab', 1)
  const built = buildLayout(lab.value.spec, createRng(seed.value))
  notes.value = built.notes
  s.scene = { no: 1, title: lab.value.place.name, intent: '', openedAtTurn: 0, map: built.map }
  s.npcs = lab.value.people.map(p => ({ id: p.id, name: p.name, role: p.role, notes: [], hostile: p.hostile, status: 'active', lastSeenScene: 1, known: true }))
  return s
})

async function generate() {
  busy.value = true
  error.value = ''
  try {
    lab.value = await $fetch<Lab>('/api/maps/random', { method: 'POST', body: { hint: hint.value.trim() }, timeout: 120_000 })
    seed.value = Math.floor(Math.random() * 1e9)
  }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { busy.value = false }
}
const reshuffle = () => (seed.value = Math.floor(Math.random() * 1e9))
const onDraw = (mode: string) => (mode === 'reseed' ? reshuffle() : generate())
</script>

<template>
  <div class="lab">
    <header class="top">
      <h1><span class="neon">NIGHT CITY</span> SOLO · map lab</h1>
      <AppNav />
      <div class="row">
        <input v-model="hint" placeholder="optional hint: 'rooftop deal gone wrong', 'ripperdoc clinic raid'…" style="width: min(420px, 50vw)" @keyup.enter="generate">
        <button class="primary" :disabled="busy" @click="generate">{{ busy ? 'the GM is inventing…' : 'Generate' }}</button>
        <button v-if="lab" :disabled="busy" title="same place, new random layout (instant)" @click="reshuffle">New layout</button>
      </div>
    </header>

    <main class="body">
      <div v-if="error" class="error">{{ error }}</div>
      <div v-if="!lab && !busy" class="dim empty">Press <b>Generate</b>: the GM invents a place and a scene (~10 s), the engine lays it out.</div>
      <div v-if="busy && !lab" class="dim empty pulse">the GM is inventing a place…</div>

      <template v-if="lab && state">
        <section class="panel info">
          <h2 style="margin: 0">{{ lab.place.name }} <span class="dim small">{{ lab.place.district }}</span></h2>
          <p class="dim small">{{ lab.place.description }}</p>
          <p class="prose">{{ lab.scene }}</p>
          <div class="small">
            <div v-for="p in lab.people" :key="p.id"><span :class="p.hostile ? 'hostile' : 'friendly'">●</span> {{ p.name }} <span class="dim">{{ p.role }}{{ p.hostile ? ' · hostile' : '' }}</span></div>
          </div>
          <div class="dim small">
            {{ lab.spec.archetype }} · {{ lab.spec.size }} · {{ lab.spec.enclosure }} · seed {{ seed }}<template v-if="lab.ms"> · GM took {{ (lab.ms / 1000).toFixed(1) }}s</template>
          </div>
          <div v-if="notes.length" class="dim small">builder: {{ notes.join('; ') }}</div>
        </section>
        <section class="mapcol">
          <GridMap :state="state" :busy="busy" @draw="onDraw" />
        </section>
      </template>
    </main>
    <AppFooter />
  </div>
</template>

<style scoped>
.lab { min-height: 100vh; display: flex; flex-direction: column; }
.top { display: flex; align-items: center; gap: 16px; padding: 10px 16px; border-bottom: 1px solid var(--line); flex-wrap: wrap; position: sticky; top: 0; z-index: 5; background: var(--bg); }
.top h1 { font-size: 16px; margin-right: auto; }
.home { color: inherit; text-decoration: none; }
.neon { color: var(--neon); }
.body { display: grid; grid-template-columns: minmax(260px, 380px) 1fr; gap: 12px; padding: 12px; align-items: start; }
.info { display: flex; flex-direction: column; gap: 6px; }
.info h2 { text-transform: none; letter-spacing: 0; font-size: 17px; color: var(--neon); }
.prose { font-family: Georgia, serif; line-height: 1.5; margin: 0; }
.mapcol { --map-cell: clamp(22px, 2.2vw, 36px); }
.hostile { color: var(--red); } .friendly { color: var(--cyan); }
.empty { grid-column: 1 / -1; padding: 40px; text-align: center; }
.error { grid-column: 1 / -1; color: var(--red); }
.small { font-size: 12px; } .dim { color: var(--dim); }
.pulse { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .4; } }
@media (max-width: 900px) { .body { grid-template-columns: 1fr; } }
</style>
