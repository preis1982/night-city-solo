<script setup lang="ts">
// Same navigation on every page: a clear way back to the game, plus the other routes.
const route = useRoute()
const links = [
  { to: '/', label: 'Game' },
  { to: '/compendium', label: 'Compendium' },
  { to: '/maps', label: 'Map lab' },
]
const onGame = computed(() => route.path === '/')
</script>

<template>
  <nav class="appnav">
    <NuxtLink v-if="!onGame" to="/" class="back">◂ Back to game</NuxtLink>
    <NuxtLink v-for="l in links" :key="l.to" :to="l.to" class="link" :class="{ on: route.path === l.to }">{{ l.label }}</NuxtLink>
  </nav>
</template>

<style scoped>
.appnav { display: flex; gap: 4px; align-items: center; }
.link, .back { text-decoration: none; font-size: 12px; padding: 4px 10px; border: 1px solid var(--line); border-radius: 4px; color: var(--dim); white-space: nowrap; }
.link:hover, .back:hover { color: var(--accent); border-color: var(--accent); }
.link.on { color: var(--accent); border-color: var(--accent); }
.back { color: var(--bg); background: var(--accent); border-color: var(--accent); font-weight: 700; margin-right: 6px; }
.back:hover { color: var(--bg); filter: brightness(1.1); }
</style>
