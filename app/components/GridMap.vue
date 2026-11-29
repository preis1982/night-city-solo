<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { distance, hasLineOfSight, inCover, METERS_PER_CELL, type Pos, type SceneMap } from '~~/engine/grid'
import { guardSight } from '~~/engine/stealth'
import { detectionZones, stealthMoves } from '~~/engine/stealthgrid'
import type { GameState } from '~~/engine/types'

import { buildTokenMenu, type MenuItem } from '~/utils/tokenMenu'

const props = defineProps<{ state: GameState, busy: boolean, cyberware?: Record<string, string[]> }>()
const emit = defineEmits<{ act: [Action], draw: [mode: 'auto' | 'reseed' | 'resketch'], turn: [{ text: string, actions?: Action[] }], focus: [string] }>()
const place = computed(() => props.state.locations.find(l => l.id === (props.state.scene?.locationId ?? props.state.locationId)))

// ---- token menu ----
const menu = ref<{ id: string, x: number, y: number, title: string, items: MenuItem[] } | null>(null)
function openMenu(id: string, ev: MouseEvent) {
  const hasChrome = (n: { templateId?: string }) => !!n.templateId && (props.cyberware?.[n.templateId]?.length ?? 0) > 0
  const items = buildTokenMenu(props.state, id, hasChrome)
  if (!items.length) return
  const name = id === 'pc' ? props.state.pc.name : props.state.npcs.find(n => n.id === id)?.name ?? id
  const x = Math.min(ev.clientX + 8, window.innerWidth - 300)
  const y = Math.min(ev.clientY + 8, window.innerHeight - 40 - items.length * 34)
  menu.value = { id, x, y: Math.max(8, y), title: name, items }
}
function choose(item: MenuItem) {
  const m = menu.value
  menu.value = null
  if (!m || item.disabled) return
  if (item.focus) { emit('focus', m.id); return }
  if (item.confirm && !confirm(item.confirm)) return
  if (item.text) emit('turn', { text: item.text, actions: item.actions })
}
const closeMenu = () => (menu.value = null)
onMounted(() => window.addEventListener('keydown', e => e.key === 'Escape' && closeMenu()))
const groups = computed(() => {
  const order: MenuItem['group'][] = ['fight', 'skill', 'talk', 'other']
  return order.map(g => menu.value?.items.filter(i => i.group === g) ?? []).filter(g => g.length)
})

const map = computed<SceneMap | undefined>(() => props.state.scene?.map)
const inFight = computed(() => !!props.state.combat)
const myTurn = computed(() => {
  const c = props.state.combat
  return !c || c.order[c.turn]?.id === 'pc'
})
const moveCells = computed(() => Math.max(2, Math.ceil(props.state.pc.stats.MOVE / 2)))
const showLabels = ref(true)
// remembered UI toggles: collapse the whole map, show the legend
const collapsed = ref(false)
const showLegend = ref(false)
onMounted(() => {
  collapsed.value = localStorage.getItem('map:collapsed') === '1'
  showLegend.value = localStorage.getItem('map:legend') === '1'
})
watch(collapsed, v => localStorage.setItem('map:collapsed', v ? '1' : '0'))
watch(showLegend, v => localStorage.setItem('map:legend', v ? '1' : '0'))
/** While sneaking: cells watched by guards who haven't spotted you yet, and where the objective is. */
const sneaking = computed(() => props.state.stealth?.status === 'active')
const tacticalStealth = computed(() => sneaking.value && !!props.state.stealth?.tactical && !!map.value)
const activeGuards = computed(() => (props.state.stealth?.guardIds ?? []).filter(id => props.state.npcs.find(n => n.id === id)?.status === 'active'))
const zones = computed(() => (tacticalStealth.value ? detectionZones(map.value!, props.state.stealth!, activeGuards.value) : new Set<string>()))
/** patrol waypoints of active guards (where they will walk), and spots being searched */
const routeCells = computed(() => {
  const out = new Set<string>()
  if (!tacticalStealth.value) return out
  for (const id of activeGuards.value) {
    const g = props.state.stealth!.guardState?.[id]
    for (const p of g?.route ?? []) out.add(`${p.x},${p.y}`)
  }
  return out
})
const searchCells = computed(() => {
  const out = new Set<string>()
  if (!tacticalStealth.value) return out
  for (const id of activeGuards.value) {
    const g = props.state.stealth!.guardState?.[id]
    const p = g?.investigate ?? g?.searchAt
    if (p) out.add(`${p.x},${p.y}`)
  }
  return out
})
const stepCells = computed(() => (tacticalStealth.value ? stealthMoves(map.value!) : new Set<string>()))
const ARROW: Record<string, string> = { '1,0': '→', '1,1': '↘', '0,1': '↓', '-1,1': '↙', '-1,0': '←', '-1,-1': '↖', '0,-1': '↑', '1,-1': '↗' }
const facingArrow = (id: string) => {
  const g = props.state.stealth?.guardState?.[id]
  return tacticalStealth.value && g && activeGuards.value.includes(id) ? ARROW[g.facing.join(',')] : ''
}
const watched = computed(() => {
  const m = map.value
  const out = new Set<string>()
  if (!m || !sneaking.value || tacticalStealth.value) return out
  for (const id of props.state.stealth!.guardIds) {
    const n = props.state.npcs.find(x => x.id === id)
    const p = m.tokens[id]
    if (p && n?.status === 'active' && !n.hostile) for (const c of guardSight(m, p)) out.add(c)
  }
  return out
})
const objective = computed(() => (sneaking.value ? props.state.stealth?.target : undefined))
const KIND: Record<string, string> = { '.': 'floor', '#': 'wall', 'c': 'cover', 'd': 'door', '~': 'hazard', 'o': 'obstacle' }

/** Cells reachable this turn (BFS over free cells), shown as a highlight in fights. */
const reachable = computed(() => {
  const m = map.value
  const pc = m?.tokens.pc
  const set = new Set<string>()
  if (!m || !pc || !inFight.value || !myTurn.value) return set
  const taken = new Set(Object.entries(m.tokens).filter(([id]) => id !== 'pc').map(([, p]) => `${p.x},${p.y}`))
  const free = (x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && !'#co'.includes(m.tiles[y]![x]!) && !taken.has(`${x},${y}`)
  const depth = new Map([[`${pc.x},${pc.y}`, 0]])
  const q: Pos[] = [pc]
  while (q.length) {
    const p = q.shift()!
    const d = depth.get(`${p.x},${p.y}`)!
    if (d >= moveCells.value) continue
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const n = { x: p.x + dx, y: p.y + dy }
      const k = `${n.x},${n.y}`
      if ((dx || dy) && !depth.has(k) && free(n.x, n.y)) { depth.set(k, d + 1); q.push(n); set.add(k) }
    }
  }
  return set
})

interface Token { id: string, x: number, y: number, label: string, cls: string, title: string }
const tokens = computed<Token[]>(() => {
  const m = map.value
  if (!m) return []
  const pc = m.tokens.pc
  return Object.entries(m.tokens).map(([id, p]) => {
    if (id === 'pc') return { id, ...p, label: initials(props.state.pc.name), cls: 'pc', title: `${props.state.pc.name} (you)` }
    const n = props.state.npcs.find(x => x.id === id)
    const status = n?.status ?? 'active'
    const d = pc ? distance(pc, p) : 0
    const sight = pc && !hasLineOfSight(m, pc, p) ? ', out of sight' : ''
    const cover = pc && inCover(m, pc, p) ? ', in cover' : ''
    return {
      id, ...p, label: initials(n?.name ?? '?'),
      cls: [n?.hostile ? 'hostile' : n?.ally ? 'ally' : props.state.stealth?.guardIds.includes(id) ? 'guard' : 'friendly', status, n?.tier ?? ''].join(' '),
      title: `${n?.name ?? id}${n?.maxHp ? ` · ${n.hp}/${n.maxHp} HP` : ''} · ${d * METERS_PER_CELL} m${sight}${cover}${status !== 'active' ? ` · ${status}` : ''}`,
    }
  })
})
const initials = (name: string) => name.replace(/#(\d+)/, ' $1').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase()

const TILE_NAME: Record<string, string> = { floor: 'open floor', wall: 'wall (blocks movement and sight)', cover: 'cover (blocks movement; +3 DV against shots through it)', obstacle: 'obstacle (blocks movement and sight)', door: 'door / opening', hazard: 'hazard' }
const occupiedCell = (x: number, y: number) => Object.values(map.value?.tokens ?? {}).some(p => p.x === x && p.y === y)
/** Can the player click this cell to move there right now? */
function canWalk(ch: string, x: number, y: number) {
  if ('#co'.includes(ch) || occupiedCell(x, y)) return false
  if (tacticalStealth.value) return stepCells.value.has(`${x},${y}`)
  return inFight.value ? reachable.value.has(`${x},${y}`) : true
}
function cellTitle(ch: string, x: number, y: number) {
  const f = featureAt(x, y)
  const what = f?.label ? `${f.label} — ${TILE_NAME[KIND[ch]!]}` : TILE_NAME[KIND[ch]!]
  const zone = tacticalStealth.value && !'#co'.includes(ch) ? (zones.value.has(`${x},${y}`) ? '\nWATCHED by a guard' : '\nblind spot') : ''
  const move = canWalk(ch, x, y) ? (tacticalStealth.value ? '\nclick: creep here (one turn)' : inFight.value ? '\nclick: move here (uses your turn)' : '\nclick: walk here') : ''
  return `${what}${zone}${move}`
}
const featureAt = (x: number, y: number) => map.value?.features.slice().reverse().find(f => x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h)

function clickCell(x: number, y: number, ev?: MouseEvent) {
  const m = map.value
  if (!m || props.busy) return
  const tok = Object.entries(m.tokens).find(([, p]) => p.x === x && p.y === y)
  if (tok) {
    if (ev) openMenu(tok[0], ev)
    return
  }
  closeMenu()
  if (tacticalStealth.value) {
    if (stepCells.value.has(`${x},${y}`)) emit('turn', { text: 'I creep forward.', actions: [{ type: 'stealth.move', x, y }] })
    return
  }
  if (inFight.value) {
    if (myTurn.value && reachable.value.has(`${x},${y}`)) emit('act', { type: 'combat.moveTo', x, y })
  }
  else emit('act', { type: 'token.move', x, y })
}
</script>

<template>
  <div class="gridwrap panel">
    <div class="line">
      <button class="maptoggle" :aria-expanded="!collapsed" @click="collapsed = !collapsed"><span class="chev">{{ collapsed ? '▸' : '▾' }}</span><h2 style="margin: 0">Map</h2></button>
      <span class="dim small">
        <template v-if="map"><span :title="place?.mapLayout ? 'saved: this layout comes back every visit · 2 m cells' : '2 m cells'">{{ place?.name ?? '' }}</span></template>
      </span>
      <span class="row" style="gap: 4px">
        <button v-if="!map" class="mini" :disabled="busy || !state.scene" :title="place?.mapLayout ? `use the saved map of ${place.name}` : 'the GM describes this place, the engine builds it (~5–10 s); saved for next time'" @click="emit('draw', 'auto')">{{ place?.mapLayout ? 'saved map' : 'draw map' }}</button>
        <button v-if="map && place?.mapSpec" class="mini" :disabled="busy || !!state.combat" title="same place, new random layout (instant); replaces the saved map" @click="emit('draw', 'reseed')">new layout</button>
        <button v-if="map" class="mini" :disabled="busy || !!state.combat" title="ask the GM to describe this place again (~5–10 s); replaces the saved map" @click="emit('draw', 'resketch')">re-sketch</button>
      </span>
    </div>
    <div v-if="map && !collapsed" class="grid" :style="{ gridTemplateColumns: `repeat(${map.w}, var(--cell))`, gridTemplateRows: `repeat(${map.h}, var(--cell))` }">
      <template v-for="(row, y) in map.tiles" :key="y">
        <div
          v-for="(ch, x) in row" :key="`${x},${y}`"
          class="cell" :class="[KIND[ch], { reach: reachable.has(`${x},${y}`) || stepCells.has(`${x},${y}`), walk: canWalk(ch, x, y), watched: watched.has(`${x},${y}`) || zones.has(`${x},${y}`), blind: tacticalStealth && !'#co'.includes(ch) && !zones.has(`${x},${y}`), route: routeCells.has(`${x},${y}`), search: searchCells.has(`${x},${y}`) }]"
          :style="{ gridColumn: x + 1, gridRow: y + 1 }"
          :title="cellTitle(ch, x, y)"
          @click="clickCell(x, y)"
        />
      </template>
      <div v-if="objective" class="objective" :style="{ gridColumn: objective.x + 1, gridRow: objective.y + 1 }" :title="`objective: ${state.stealth?.objective}`">★</div>
      <div
        v-for="t in tokens" :key="t.id"
        class="token" :class="t.cls" :title="t.title"
        :style="{ gridColumn: t.x + 1, gridRow: t.y + 1 }"
        @click.stop="clickCell(t.x, t.y, $event)"
      >{{ t.label }}<span v-if="facingArrow(t.id)" class="facing">{{ facingArrow(t.id) }}</span></div>
      <div
        v-for="(f, i) in map.features.filter(f => showLabels && f.label && f.w >= 2 && f.w * f.h >= 3)" :key="`l${i}`"
        class="flabel" :style="{ gridColumn: `${f.x + 1} / span ${f.w}`, gridRow: `${f.y + 1} / span ${f.h}` }"
      ><span>{{ f.label }}</span></div>
    </div>
    <div v-if="map && !collapsed" class="legendbar">
      <button class="mini" @click="showLegend = !showLegend">{{ showLegend ? 'hide legend' : 'legend' }}</button>
      <label class="small dim"><input v-model="showLabels" type="checkbox"> labels</label>
    </div>
    <div v-if="map && !collapsed && showLegend" class="legend">
      <span><i class="sw floor" />floor</span>
      <span><i class="sw wall" />wall</span>
      <span><i class="sw obstacle" />obstacle</span>
      <span><i class="sw cover" />cover (+3 DV)</span>
      <span><i class="sw door" />door</span>
      <span><i class="sw hazard" />hazard</span>
      <span v-if="inFight"><i class="sw floor reach" />you can move here</span>
      <span v-if="sneaking"><i class="tk guard">G</i>guard (unaware)</span>
      <span v-if="sneaking"><i class="sw floor watched" />{{ tacticalStealth ? 'detection zone' : 'watched by a guard' }}</span>
      <span v-if="tacticalStealth"><i class="sw floor blind" />blind spot</span>
      <span v-if="tacticalStealth"><i class="sw floor route" />patrol waypoint</span>
      <span v-if="tacticalStealth && searchCells.size"><i class="sw floor search" />being searched</span>
      <span v-if="tacticalStealth"><i class="sw floor reach" />you can creep here</span>
      <span v-if="sneaking"><i class="objstar">★</i>objective</span>
      <span><i class="tk pc">N</i>you</span>
      <span><i class="tk hostile">E</i>hostile</span>
      <span v-if="state.crew?.length"><i class="tk ally">C</i>crew</span>
      <span><i class="tk friendly">P</i>other</span>
    </div>
    <div v-if="map && !collapsed" class="dim small hint">
      <template v-if="tacticalStealth">One cell per turn. Stay green, avoid red; click a guard from behind for a takedown.</template>
      <template v-else-if="inFight">Click a highlighted cell to move ({{ moveCells }} cells), or someone for actions.</template>
      <template v-else>Click a cell to walk, or someone for actions.</template>
    </div>
    <div v-else-if="!map" class="dim small">No map for this scene. One is drawn automatically when a fight starts.</div>

    <!-- token action menu -->
    <div v-if="menu" class="menu-backdrop" @click="closeMenu" @contextmenu.prevent="closeMenu" />
    <div v-if="menu" class="menu panel" :style="{ left: `${menu.x}px`, top: `${menu.y}px` }">
      <div class="menu-title">{{ menu.title }}</div>
      <template v-for="(g, gi) in groups" :key="gi">
        <div v-if="gi" class="sep" />
        <button
          v-for="(item, i) in g" :key="i"
          class="menu-item" :class="{ off: !!item.disabled }" :disabled="busy && !item.focus"
          :title="item.disabled ?? item.detail ?? ''" @click="choose(item)"
        >
          <span>{{ item.label }}</span>
          <small>{{ item.disabled ?? item.detail ?? '' }}</small>
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.gridwrap { --cell: var(--map-cell, clamp(16px, 2.1vw, 26px)); display: flex; flex-direction: column; gap: 6px; }
.line { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.grid { display: grid; gap: 1px; background: #0a0d12; padding: 1px; width: max-content; max-width: 100%; overflow: auto; position: relative; border: 1px solid var(--line); }
.cell { background: #1b2130; position: relative; }
.cell.walk { cursor: pointer; }
.cell.walk:hover { background: #2a3245; box-shadow: inset 0 0 0 1px #f3e60088; }
.cell.wall { background: #8a93a8; }
.cell.obstacle { background: #4a5368; background-image: linear-gradient(45deg, transparent 45%, #2e3444 45% 55%, transparent 55%), linear-gradient(-45deg, transparent 45%, #2e3444 45% 55%, transparent 55%); }
.cell.cover { background: #8a6a2a; box-shadow: inset 0 0 0 2px #5c4518; }
.cell.door { background: #2f7f8f; }
.cell.hazard { background: repeating-linear-gradient(45deg, #8a2233 0 3px, #3a141c 3px 6px); }
.cell.watched { background-image: linear-gradient(#ff3b5c40, #ff3b5c40); }
.cell.blind { background-image: linear-gradient(#2ecc7126, #2ecc7126); }
.sw.blind { background: #1d3a2c; }
.cell.route::after { content: ''; position: absolute; inset: 40%; border-radius: 50%; background: #ff9f1c99; }
.cell.search { box-shadow: inset 0 0 0 2px #ff9f1c; }
.sw.route { background: radial-gradient(circle, #ff9f1c99 25%, transparent 30%), #1d3a2c; }
.sw.search { box-shadow: inset 0 0 0 2px #ff9f1c; }
.token { position: relative; }
.facing { position: absolute; right: -6px; bottom: -6px; font-size: 11px; color: #ff9f1c; text-shadow: 0 0 3px #000, 0 0 3px #000; }
.objective { z-index: 2; display: grid; place-items: center; color: var(--neon); font-size: 18px; text-shadow: 0 0 6px var(--neon); pointer-events: none; }
.sw.watched { background: #3a1f2a; }
.objstar { color: var(--neon); font-style: normal; }
.cell.reach { background: #2e3a1a; box-shadow: inset 0 0 0 1px #f3e60066; }
.token { z-index: 2; display: grid; place-items: center; border-radius: 50%; font-size: 10px; font-weight: 700; margin: 2px; cursor: pointer; user-select: none; }
.token.pc { background: var(--neon); color: #000; box-shadow: 0 0 6px var(--neon); }
.token.hostile { background: var(--red); color: #fff; }
.token.ally { background: var(--green); color: #000; }
.token.friendly { background: var(--cyan); color: #000; }
.token.guard { background: #ff9f1c; color: #000; box-shadow: 0 0 0 2px #ff9f1c55; }
.token.boss, .token.miniboss { box-shadow: 0 0 0 2px #fff; }
.token.down, .token.dead, .token.fled { opacity: .3; }
.flabel { z-index: 1; pointer-events: none; display: grid; place-items: center; overflow: hidden; }
.flabel span { font-size: 9px; line-height: 1.1; color: #fff; background: #000a; padding: 1px 3px; border-radius: 2px; text-align: center; max-width: 100%; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 11px; color: var(--dim); align-items: center; }
.legend span, .legend label { display: inline-flex; align-items: center; gap: 4px; }
.sw { display: inline-block; width: 12px; height: 12px; border-radius: 2px; }
.sw.floor { background: #1b2130; outline: 1px solid #333c50; }
.sw.wall { background: #8a93a8; }
.sw.obstacle { background: #4a5368; }
.sw.cover { background: #8a6a2a; }
.sw.door { background: #2f7f8f; }
.sw.hazard { background: repeating-linear-gradient(45deg, #8a2233 0 3px, #3a141c 3px 6px); }
.sw.reach { background: #2e3a1a; outline: 1px solid #f3e60088; }
.tk { display: inline-grid; place-items: center; width: 14px; height: 14px; border-radius: 50%; font-size: 8px; font-style: normal; font-weight: 700; }
.tk.pc { background: var(--neon); color: #000; }
.tk.guard { background: #ff9f1c; color: #000; } .tk.hostile { background: var(--red); color: #fff; } .tk.friendly { background: var(--cyan); color: #000; } .tk.ally { background: var(--green); color: #000; }
.hint { margin-top: -2px; }
.mini { padding: 1px 8px; font-size: 12px; }
.maptoggle { display: flex; align-items: center; gap: 6px; border: 0; background: none; padding: 0; color: inherit; }
.maptoggle .chev { color: var(--dim); font-size: 11px; width: 10px; }
.legendbar { display: flex; gap: 10px; align-items: center; }
.gridwrap { width: min-content; max-width: 100%; }
.gridwrap > .line { min-width: 100%; white-space: nowrap; }
.menu-backdrop { position: fixed; inset: 0; z-index: 20; }
.menu { position: fixed; z-index: 21; width: 290px; padding: 6px; gap: 2px; display: flex; flex-direction: column; box-shadow: 0 8px 30px #000c; }
.menu-title { font-weight: 700; color: var(--neon); padding: 2px 6px 6px; }
.menu-item { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; text-align: left; border: 0; background: transparent; padding: 4px 6px; border-radius: 4px; }
.menu-item:hover:not(:disabled) { background: #1f2533; color: var(--text); }
.menu-item small { color: var(--dim); font-size: 11px; }
.menu-item.off span { color: var(--dim); }
.menu-item.off small { color: #b4565f; }
.sep { height: 1px; background: var(--line); margin: 3px 0; }
.small { font-size: 12px; }
.dim { color: var(--dim); }
</style>
