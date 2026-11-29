<script setup lang="ts">
import type { Action } from '~~/engine/dispatch'
import { fixerDiscount } from '~~/engine/roles'
import { sells } from '~~/engine/economy'
import type { GameState } from '~~/engine/types'

interface ShopItem { id: string, name: string, kind: string, price: number, description: string, availability: string }
const props = defineProps<{ state: GameState, items: ShopItem[], access: { vendor?: string, general: boolean, ripperdoc: boolean, markup?: number, place?: string }, busy: boolean }>()
const emit = defineEmits<{ act: [Action] }>()

const KINDS = ['weapon', 'armor', 'consumable', 'gear', 'ammo', 'cyberware']
const discount = computed(() => fixerDiscount(props.state))
const price = (p: number) => Math.round(p * (props.access.markup ?? 1) * (1 - discount.value))
/** What this vendor sells: general = everything but chrome; ripperdoc = chrome + medical consumables. */
const forSale = computed(() => [...KINDS, 'explosive'].map(k => [k, props.items.filter(i => i.kind === k && sells(props.access.vendor as never, i as never))] as const).filter(([, l]) => l.length))
const eb = computed(() => props.state.pc.eddies ?? 0)
</script>

<template>
  <CollapsiblePanel id="shop" title="Shop">
    <template #summary><span class="dim small sum">{{ access.place ?? 'anywhere' }} · {{ eb }}eb{{ discount ? ` · ${Math.round(discount * 100)}% off` : '' }}</span></template>
    <div v-for="[kind, list] in forSale" :key="kind" class="grp">
      <h2>{{ kind }}</h2>
      <div v-for="it in list" :key="it.id" class="line" :title="it.description">
        <span class="small">{{ it.name }}</span>
        <button v-if="kind === 'cyberware'" class="mini" :disabled="busy || eb < it.price" :title="`${it.description} Costs Humanity.`" @click="emit('act', { type: 'cyber.install', itemId: it.id })">install {{ it.price }}eb</button>
        <button v-else class="mini" :disabled="busy || eb < price(it.price)" @click="emit('act', { type: 'item.buy', itemId: it.id, qty: 1 })">{{ price(it.price) }}eb</button>
      </div>
    </div>
    <div class="dim small">Selling (half price) is in Character → Inventory.</div>
  </CollapsiblePanel>
</template>

<style scoped>
.sum { margin-left: 4px; text-transform: none; letter-spacing: 0; }
.grp h2 { margin: 4px 0 2px; }
.line { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 1px 0; }
.mini { padding: 1px 8px; font-size: 12px; }
</style>
