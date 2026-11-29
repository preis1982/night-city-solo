<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import type { GameState } from '~~/engine/types'

const props = defineProps<{ state: GameState, busy: boolean, focused?: string | null }>()
const emit = defineEmits<{ act: [Action] }>()

const rows = computed(() => {
  const c = props.state.combat!
  return c.order.map((o, i) => {
    const npc = o.id === 'pc' ? null : props.state.npcs.find(n => n.id === o.id)
    const hp = npc ? npc.hp ?? 0 : props.state.pc.hp
    const max = npc ? npc.maxHp ?? 1 : props.state.pc.maxHp
    const status = npc ? npc.status ?? 'active' : props.state.pc.hp < 1 ? 'dying' : 'active'
    return { ...o, i, name: npc?.name ?? props.state.pc.name, hp, max, status, tier: npc?.tier, current: i === c.turn, armor: npc?.armor ?? props.state.pc.armor }
  })
})
const myTurn = computed(() => rows.value.find(r => r.current)?.id === 'pc')
</script>

<template>
  <div class="panel stack combat">
    <div class="line"><h2 style="margin: 0">Fight · round {{ state.combat!.round }}</h2>
      <button class="mini" :disabled="busy" title="end the fight (e.g. you escaped)" @click="emit('act', { type: 'combat.end' })">end</button>
    </div>
    <div v-for="r in rows" :id="`npc-${r.id}`" :key="r.id" class="row-c" :class="[{ current: r.current, me: r.id === 'pc', out: r.status !== 'active' && r.status !== 'dying', focused: focused === r.id }, r.tier]">
      <div class="line">
        <span>{{ r.current ? '▶ ' : '' }}<b>{{ r.name }}</b> <span class="dim small">init {{ r.initiative }}</span></span>
        <span class="dim small">
          <template v-if="r.id !== 'pc'">{{ r.band }}</template>{{ r.cover ? ' · cover' : '' }} · SP {{ r.armor.head }}/{{ r.armor.body }}
        </span>
      </div>
      <div class="hp"><div class="bar" :style="{ width: `${Math.max(0, 100 * r.hp / r.max)}%` }" /><span>{{ r.hp }}/{{ r.max }}{{ r.status !== 'active' ? ` · ${r.status}` : '' }}</span></div>
      <div v-if="r.id !== 'pc' && r.status === 'active' && myTurn" class="row quick">
        <button class="mini" :disabled="busy" @click="emit('act', { type: 'combat.attack', target: r.id, aim: 'body' })">attack</button>
        <button class="mini" :disabled="busy" title="−8 to hit, double damage after armor" @click="emit('act', { type: 'combat.attack', target: r.id, aim: 'head' })">headshot</button>
        <button class="mini" :disabled="busy || r.band === 'melee'" @click="emit('act', { type: 'combat.move', direction: 'closer', target: r.id })">closer</button>
        <button class="mini" :disabled="busy || r.band === 'far'" @click="emit('act', { type: 'combat.move', direction: 'away', target: r.id })">away</button>
      </div>
    </div>
    <div v-if="myTurn" class="row">
      <button class="mini" :disabled="busy" @click="emit('act', { type: 'combat.cover' })">take cover</button>
      <button class="mini" :disabled="busy" title="skip your action" @click="emit('act', { type: 'combat.advance' })">wait</button>
      <span class="dim small">…or just type what you do</span>
    </div>
  </div>
</template>

<style scoped>
.combat { border-color: var(--red); }
.line { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.row-c { border-left: 2px solid var(--line); padding: 3px 0 3px 8px; display: flex; flex-direction: column; gap: 3px; }
.row-c.current { border-left-color: var(--neon); background: #16180f; }
.row-c.focused { outline: 1px solid var(--neon); background: #2a2a10; }
.row-c.me b { color: var(--neon); }
.row-c.out { opacity: .4; }
.row-c.lieutenant b { color: var(--cyan); }
.row-c.miniboss b, .row-c.boss b { color: var(--red); }
.mini { padding: 1px 7px; font-size: 11px; }
.quick { gap: 4px; }
.dim { color: var(--dim); }
.small { font-size: 11px; }
.hp { position: relative; height: 14px; background: #1a1f2b; border-radius: 3px; font-size: 11px; }
.hp .bar { position: absolute; inset: 0 auto 0 0; background: #6b1f2e; border-radius: 3px; }
.row-c.me .hp .bar { background: #1f6b4a; }
.hp span { position: relative; padding-left: 6px; }
</style>
