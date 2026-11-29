<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { pcPenalty } from '~~/engine/healing'
import { roleSkillBonus } from '~~/engine/roles'
import { statForSkill } from '~~/engine/skills'
import { ALERT_MAX, alertLevel, APPROACH_IDS, APPROACHES, BRIBE_COST, stageDv, type Approach } from '~~/engine/stealth'
import type { GameState } from '~~/engine/types'

const props = defineProps<{ state: GameState, busy: boolean }>()
const emit = defineEmits<{ turn: [{ text: string, actions?: Action[] }] }>()
const inf = computed(() => props.state.stealth!)
const level = computed(() => alertLevel(inf.value.alert))

function base(skill: string) {
  const pc = props.state.pc
  const k = pc.skills.find(x => x.name.toLowerCase() === skill.toLowerCase())
  const stat = k?.stat ?? statForSkill(skill) ?? 'DEX'
  return pc.stats[stat] + (k?.level ?? 0) + roleSkillBonus(props.state, skill).value - pcPenalty(props.state).penalty
}
const options = computed(() => APPROACH_IDS
  .filter(a => !(a === 'hack' && inf.value.camerasDown && !inf.value.cameras))
  .map((a: Approach) => ({
    id: a, ...APPROACHES[a], base: base(APPROACHES[a].skill), dv: stageDv(inf.value, a),
    cost: a === 'bribe' ? BRIBE_COST[inf.value.security] : 0,
  })))
const stage = computed(() => inf.value.stages[inf.value.stage])
const tactical = computed(() => !!inf.value.tactical && !!props.state.scene?.map)
const atObjective = computed(() => {
  const pc = props.state.scene?.map?.tokens.pc
  const t = inf.value.target
  return !!pc && !!t && Math.max(Math.abs(pc.x - t.x), Math.abs(pc.y - t.y)) <= 1
})
const finishOptions = computed(() => options.value.filter(o => ['hack', 'lockpick', 'sneak', 'climb', 'bluff'].includes(o.id)))
const act = (text: string, a: Action) => emit('turn', { text, actions: [a] })
function go(a: typeof options.value[number]) {
  emit('turn', { text: `${a.label}: ${stage.value?.title ?? ''}`.trim(), actions: [{ type: 'stealth.attempt', approach: a.id }] })
}
</script>

<template>
  <div class="panel stack stealth" :class="level">
    <div class="line"><h2 style="margin: 0">Infiltration</h2><span class="small dim">{{ inf.security }} security</span></div>
    <div class="small"><b>{{ inf.objective }}</b></div>
    <ol class="stages small">
      <li v-for="(st, i) in inf.stages" :key="i" :class="{ done: i < inf.stage, now: i === inf.stage && inf.status === 'active' }">
        {{ st.title }}<div v-if="i === inf.stage && st.description" class="dim">{{ st.description }}</div>
      </li>
    </ol>
    <div class="clock" :title="`alert ${inf.alert}/${ALERT_MAX}`">
      <span v-for="n in ALERT_MAX" :key="n" class="seg" :class="{ on: n <= inf.alert }" />
      <span class="small lvl">{{ level }}</span>
    </div>
    <div v-if="inf.camerasDown && inf.cameras" class="small dim">cameras looped: −2 DV</div>
    <template v-if="inf.status === 'active' && tactical">
      <div class="small dim">Turn {{ inf.turns ?? 0 }} · one action per turn, then the guards move. Click a highlighted cell to creep, click a guard for a takedown.</div>
      <template v-if="atObjective">
        <div class="small neon">At the objective. Finish it with:</div>
        <div class="approaches">
          <button v-for="a in finishOptions" :key="a.id" class="mini appr" :disabled="busy" :title="`${a.skill} ${a.base} + d10 must beat DV ${a.dv}`" @click="act(`${a.label}: ${inf.objective}`, { type: 'stealth.complete', approach: a.id })">
            <span>{{ a.label }}</span><small>{{ a.skill }} {{ a.base }} vs {{ a.dv }}</small>
          </button>
        </div>
      </template>
      <div class="row tacrow">
        <button class="mini" :disabled="busy" title="one step toward the ★" @click="act('I creep toward the objective.', { type: 'stealth.advance' })">step toward ★</button>
        <button class="mini" :disabled="busy" title="stay put and let the guards move" @click="act('I stay still and wait.', { type: 'stealth.wait' })">wait</button>
        <button class="mini" :disabled="busy" :title="`Acting ${options.find(o => o.id === 'distract')?.base} vs ${options.find(o => o.id === 'distract')?.dv}: nearby guards go look elsewhere`" @click="act('I make a noise away from me to draw them off.', { type: 'stealth.distract' })">distract</button>
        <button v-if="inf.cameras && !inf.camerasDown" class="mini" :disabled="busy" :title="`Electronics/Security Tech vs ${options.find(o => o.id === 'hack')?.dv}: −2 DV for everything after`" @click="act('I loop the security cameras.', { type: 'stealth.trick', approach: 'hack' })">loop cameras</button>
      </div>
      <div class="row">
        <button class="mini danger" :disabled="busy" @click="emit('turn', { text: 'Screw subtlety. I go in guns blazing.', actions: [{ type: 'stealth.loud' }] })">go loud</button>
        <button class="mini" :disabled="busy" @click="emit('turn', { text: 'I back off and slip away.', actions: [{ type: 'stealth.abort' }] })">abandon</button>
      </div>
    </template>
    <template v-else-if="inf.status === 'active'">
      <div class="approaches">
        <button v-for="a in options" :key="a.id" class="mini appr" :disabled="busy || (a.cost > 0 && (state.pc.eddies ?? 0) < a.cost)" :title="`${a.skill} ${a.base} + d10 must beat DV ${a.dv}`" @click="go(a)">
          <span>{{ a.label }}</span>
          <small>{{ a.skill }} {{ a.base }} vs {{ a.dv }}{{ a.cost ? ` · ${a.cost}eb` : '' }}</small>
        </button>
      </div>
      <div class="row">
        <button class="mini danger" :disabled="busy" @click="emit('turn', { text: 'Screw subtlety. I go in guns blazing.', actions: [{ type: 'stealth.loud' }] })">go loud</button>
        <button class="mini" :disabled="busy" @click="emit('turn', { text: 'I back off and slip away.', actions: [{ type: 'stealth.abort' }] })">abandon</button>
        <span class="small dim">…or describe what you do</span>
      </div>
    </template>
    <div v-else class="small" :class="inf.status">{{ inf.status === 'done' ? 'Objective reached.' : inf.status === 'aborted' ? 'You backed out.' : 'Blown. It\'s a fight now.' }}</div>
  </div>
</template>

<style scoped>
.stealth { border-color: #3d5a9e; }
.stealth.suspicious { border-color: #b8860b; } .stealth.alarmed, .stealth.lockdown { border-color: var(--red); }
.line { display: flex; justify-content: space-between; align-items: center; }
.stages { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 2px; }
.stages .done { color: var(--dim); text-decoration: line-through; } .stages .now { color: var(--neon); }
.clock { display: flex; gap: 3px; align-items: center; }
.seg { width: 22px; height: 10px; border-radius: 2px; background: #1a1f2b; border: 1px solid var(--line); }
.seg.on { background: #b8860b; } .alarmed .seg.on, .lockdown .seg.on { background: var(--red); }
.lvl { margin-left: 6px; text-transform: uppercase; letter-spacing: .08em; }
.suspicious .lvl { color: #ffcf33; } .alarmed .lvl, .lockdown .lvl { color: var(--red); }
.approaches { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.appr { display: flex; flex-direction: column; align-items: flex-start; text-align: left; padding: 3px 6px; }
.appr small { color: var(--dim); font-size: 10px; }
.mini { font-size: 12px; padding: 1px 8px; } .danger { border-color: var(--red); color: var(--red); }
.small { font-size: 12px; } .dim { color: var(--dim); } .neon { color: var(--neon); }
.tacrow { gap: 4px; flex-wrap: wrap; }
.done { color: var(--green); } .loud { color: var(--red); }
</style>
