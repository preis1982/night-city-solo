<script setup lang="ts">
// A panel whose header toggles it open/closed; the state is remembered per `id` in localStorage.
const props = withDefaults(defineProps<{ id: string, title: string, open?: boolean, accent?: string }>(), { open: true, accent: '' })
const isOpen = ref(props.open)
onMounted(() => {
  const saved = localStorage.getItem(`panel:${props.id}`)
  if (saved !== null) isOpen.value = saved === '1'
})
function toggle() {
  isOpen.value = !isOpen.value
  localStorage.setItem(`panel:${props.id}`, isOpen.value ? '1' : '0')
}
</script>

<template>
  <section class="panel cpanel" :class="[accent, { closed: !isOpen }]">
    <header class="chead">
      <button class="ctoggle" :aria-expanded="isOpen" @click="toggle">
        <span class="chev">{{ isOpen ? '▾' : '▸' }}</span>
        <h2>{{ title }}</h2>
        <slot name="summary" />
      </button>
      <div class="cactions" @click.stop><slot name="actions" /></div>
    </header>
    <div v-show="isOpen" class="cbody"><slot /></div>
  </section>
</template>

<style scoped>
.cpanel { display: flex; flex-direction: column; gap: 8px; }
.cpanel.closed { padding-bottom: 8px; }
.chead { display: flex; align-items: center; gap: 6px; min-height: 22px; }
.ctoggle { flex: 1; display: flex; align-items: center; gap: 6px; border: 0; background: none; padding: 0; text-align: left; min-width: 0; color: inherit; overflow: hidden; }
.ctoggle:hover h2, .ctoggle:hover .chev { color: var(--text); }
.ctoggle h2 { margin: 0; white-space: nowrap; }
.chev { color: var(--dim); width: 10px; font-size: 11px; }
.cactions { display: flex; gap: 4px; align-items: center; flex: none; }
.cbody { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
</style>
