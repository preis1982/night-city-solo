<script setup lang="ts">
// Character creation: role, point-buy stats and skills, the role's kit, then a rolled lifepath.
import { BASIC_LEVEL, BASIC_SKILLS, KITS, SKILL_MAX, SKILL_POINTS, STAT_MAX, STAT_MIN, STAT_POINTS, skillCostOf, suggestedBuild, validateCharacter, type CharacterInput } from '~~/engine/chargen'
import { ROLES } from '~~/engine/roles'
import { COMMON_SKILLS } from '~~/engine/skills'
import { STATS, type GameState } from '~~/engine/types'

const route = useRoute()
const router = useRouter()
const campaignId = computed(() => String(route.query.campaign ?? ''))
const buildWorld = computed(() => route.query.world === '1')
const pitch = computed(() => String(route.query.pitch ?? ''))

const c = ref<CharacterInput>(suggestedBuild('solo', 'Nyx'))
const stage = ref<'build' | 'lifepath' | 'world'>('build')
const busy = ref(false)
const error = ref('')
const state = ref<GameState | null>(null)
const previous = ref<GameState['pc'] | null>(null)
onMounted(async () => {
  if (!campaignId.value) return
  const camp = await $fetch<{ state: GameState }>(`/api/campaigns/${campaignId.value}`).catch(() => null)
  previous.value = camp?.state.pc ?? null
  if (previous.value?.dead) c.value.name = ''
})

const role = computed(() => ROLES.find(r => r.id === c.value.roleId)!)
const kit = computed(() => KITS[c.value.roleId])
const statsLeft = computed(() => STAT_POINTS - STATS.reduce((n, k) => n + c.value.stats[k], 0))
const level = (k: string) => c.value.skills[k] ?? (BASIC_SKILLS.includes(k) ? BASIC_LEVEL : 0)
const skillsLeft = computed(() => SKILL_POINTS - Object.entries(c.value.skills).reduce((n, [k, l]) => n + skillCostOf(k, l), 0))
const errors = computed(() => validateCharacter(c.value))
const hp = computed(() => 10 + 5 * Math.ceil((c.value.stats.BODY + c.value.stats.WILL) / 2))
const skillGroups = computed(() => {
  const by: Record<string, string[]> = {}
  for (const [k, stat] of Object.entries(COMMON_SKILLS)) (by[stat] ??= []).push(k)
  return STATS.filter(s => by[s]).map(s => [s, by[s]!.sort()] as const)
})

function pickRole(id: string) {
  const keep = c.value.name
  c.value = suggestedBuild(id, keep)
}
function stat(k: typeof STATS[number], d: number) {
  const v = c.value.stats[k] + d
  if (v < STAT_MIN || v > STAT_MAX || (d > 0 && statsLeft.value <= 0)) return
  c.value.stats[k] = v
}
function skill(k: string, d: number) {
  const v = level(k) + d
  const floor = BASIC_SKILLS.includes(k) ? BASIC_LEVEL : 0
  if (v < floor || v > SKILL_MAX) return
  if (d > 0 && skillCostOf(k, v) - skillCostOf(k, level(k)) > skillsLeft.value) return
  c.value.skills[k] = v
}

async function act(action: object) {
  return $fetch<{ state: GameState }>(`/api/campaigns/${campaignId.value}/action`, { method: 'POST', body: action })
}
async function create() {
  busy.value = true; error.value = ''
  try {
    state.value = (await act({ type: 'pc.create', character: c.value })).state
    stage.value = 'lifepath'
  }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { busy.value = false }
}
async function rollLifepath() {
  busy.value = true; error.value = ''
  try { state.value = (await act({ type: 'lifepath.roll' })).state }
  catch (e: any) { error.value = e?.data?.statusMessage ?? e.message }
  finally { busy.value = false }
}
async function finish() {
  localStorage.setItem('campaign', campaignId.value)
  if (!buildWorld.value) return router.push('/')
  stage.value = 'world'
  try { await $fetch(`/api/campaigns/${campaignId.value}/world/generate`, { method: 'POST', body: { pitch: pitch.value }, timeout: 600_000 }) }
  catch (e: any) { error.value = `World generation failed: ${e?.data?.statusMessage ?? e.message}. You can still play; try again from the World tab.` ; return }
  router.push('/')
}
</script>

<template>
  <div class="cc">
    <header class="top">
      <h1><span class="neon">NIGHT CITY</span> SOLO · new character</h1>
      <AppNav />
    </header>
    <div v-if="!campaignId" class="panel empty">Open this page from a campaign (Character → new character, or when creating a campaign).</div>

    <main v-else-if="stage === 'build'" class="grid">
      <section class="panel stack">
        <div v-if="previous?.dead" class="small fallen">{{ previous.name }} is gone{{ previous.killedBy ? `, killed by ${previous.killedBy}` : '' }}. Who picks up where they left off? They inherit the world{{ previous.killedBy ? ', and a reason to settle the score' : '' }}.</div>
        <h2>Who</h2>
        <input v-model="c.name" placeholder="name or handle">
        <div class="roles">
          <button v-for="r in ROLES" :key="r.id" :class="{ on: r.id === c.roleId }" :title="r.description" @click="pickRole(r.id)">{{ r.name }}</button>
        </div>
        <div class="small"><b class="neon">{{ role.ability }}</b> — {{ role.description }}</div>
        <div class="small dim">Signature skills: {{ role.skills.join(', ') }}</div>
        <h2>Starting kit</h2>
        <div class="small">{{ kit?.weapons.map(w => `${w.name} (${w.damage})`).join(', ') }}</div>
        <div class="small">Armor SP {{ kit?.armor.head }}/{{ kit?.armor.body }} · {{ kit?.items.map(i => `${i.name}${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ') }}</div>
        <div class="small">{{ kit?.eddies ?? 500 }} eddies · HP {{ hp }} · Humanity {{ c.stats.EMP * 10 }}</div>
        <h2>Stats <span :class="statsLeft ? 'warn' : 'ok'">{{ statsLeft }} left</span></h2>
        <div class="stats">
          <div v-for="k in STATS" :key="k" class="stat">
            <span class="dim small">{{ k }}</span>
            <div class="row"><button class="mini" @click="stat(k, -1)">−</button><b>{{ c.stats[k] }}</b><button class="mini" @click="stat(k, 1)">+</button></div>
          </div>
        </div>
        <div class="dim small">Each stat {{ STAT_MIN }}–{{ STAT_MAX }}, {{ STAT_POINTS }} points in total.</div>
        <div v-for="e in errors" :key="e" class="bad small">✗ {{ e }}</div>
        <div v-if="error" class="bad small">{{ error }}</div>
        <div class="row">
          <button class="primary" :disabled="busy || errors.length > 0 || !c.name.trim()" @click="create">Create {{ c.name || 'character' }} ▸</button>
          <button :disabled="busy" @click="pickRole(c.roleId)">reset to suggested</button>
        </div>
        <div class="dim small">This replaces the campaign's current character.</div>
      </section>
      <section class="panel stack">
        <h2>Skills <span :class="skillsLeft < 0 ? 'bad' : 'ok'">{{ skillsLeft }} points left</span></h2>
        <div class="dim small">Basic skills start at {{ BASIC_LEVEL }} for free; max {{ SKILL_MAX }} at creation. <span class="neon">★</span> = role skill (bonus in play).</div>
        <div class="skills">
          <div v-for="[st, list] in skillGroups" :key="st" class="sgroup">
            <div class="dim small">{{ st }}</div>
            <div v-for="k in list" :key="k" class="skill" :class="{ has: level(k) > 0 }">
              <span class="small">{{ role.skills.includes(k) ? '★ ' : '' }}{{ k }}</span>
              <span class="row"><button class="mini" @click="skill(k, -1)">−</button><b class="small lv">{{ level(k) }}</b><button class="mini" @click="skill(k, 1)">+</button></span>
            </div>
          </div>
        </div>
      </section>
    </main>

    <main v-else-if="stage === 'lifepath'" class="one">
      <section class="panel stack">
        <h2>{{ state?.pc.name }}'s past</h2>
        <template v-if="!state?.pc.lifepath?.length">
          <p class="small">Roll a lifepath: where {{ state?.pc.name }} grew up, family, a friend, an enemy, love, and a goal. The people become real NPCs in your world and the goal becomes a personal thread.</p>
          <div class="row"><button class="primary" :disabled="busy" @click="rollLifepath">🎲 Roll lifepath</button><button :disabled="busy" @click="finish">skip</button></div>
        </template>
        <template v-else>
          <div v-for="e in state.pc.lifepath" :key="e.label" class="small lp"><span class="dim">{{ e.label }}</span> {{ e.text }}</div>
          <div class="row"><button class="primary" :disabled="busy" @click="finish">{{ buildWorld ? 'Build the world ▸' : 'Play ▸' }}</button></div>
        </template>
        <div v-if="error" class="bad small">{{ error }}</div>
      </section>
    </main>

    <main v-else class="one">
      <section class="panel stack">
        <h2>Building the world</h2>
        <p v-if="!error" class="pulse">The GM is building the world around {{ state?.pc.name }}: plot, side threads, people and places… (~1–3 min)</p>
        <div v-if="error" class="bad small">{{ error }}</div>
        <NuxtLink v-if="error" to="/" class="small">◂ back to the game</NuxtLink>
      </section>
    </main>
    <AppFooter />
  </div>
</template>

<style scoped>
.cc { min-height: 100vh; display: flex; flex-direction: column; }
.top { display: flex; align-items: center; gap: 16px; padding: 10px 16px; border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 5; background: var(--bg); }
.top h1 { font-size: 16px; margin-right: auto; }
.neon { color: var(--accent); }
.grid { display: grid; grid-template-columns: minmax(320px, 1fr) 2fr; gap: 12px; padding: 12px; align-items: start; }
.one { max-width: 720px; margin: 24px auto; padding: 0 12px; }
.roles { display: flex; flex-wrap: wrap; gap: 4px; }
.roles button.on { border-color: var(--accent); color: var(--accent); }
.stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
.stat { display: flex; flex-direction: column; align-items: center; border: 1px solid var(--line); border-radius: 4px; padding: 4px; }
.skills { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
.sgroup { display: flex; flex-direction: column; gap: 2px; }
.skill { display: flex; justify-content: space-between; align-items: center; color: var(--dim); }
.skill.has { color: var(--text); }
.lv { width: 16px; text-align: center; }
.mini { padding: 0 7px; font-size: 12px; }
.ok { color: var(--success); } .warn { color: var(--warn); } .bad { color: var(--danger); }
h2 span { text-transform: none; letter-spacing: 0; margin-left: 6px; }
.lp { padding: 2px 0; border-bottom: 1px solid #ffffff08; }
.lp .dim { display: inline-block; width: 70px; }
.empty { margin: 24px; }
.fallen { color: var(--danger); border-left: 2px solid var(--danger); padding-left: 8px; }
.pulse { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .5; } }
@media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
@media (max-width: 760px) {
  .grid { padding: 8px; }
  .stats { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
  .stat .row { flex-wrap: nowrap; gap: 2px; }
  .stat .mini { padding: 0 5px; }
  .skills { grid-template-columns: 1fr; }
}
</style>
