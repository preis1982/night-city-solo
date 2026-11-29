<template>
  <!-- always on screen: the license credit for the CC-BY-SA oracle tables -->
  <footer class="appfooter dim small">
    Oracle tables: <a href="https://inflatablestudios.itch.io/one-page-solo-engine" target="_blank">One Page Solo Engine</a> by Karl Hendricks, CC-BY-SA 4.0 (domains renamed).
  </footer>
</template>

<style scoped>
.appfooter { position: sticky; bottom: 0; z-index: 5; margin-top: auto; padding: 6px 16px; border-top: 1px solid var(--line); background: var(--bg); }
.appfooter a { color: var(--dim); }
@media (max-width: 760px) {
  .appfooter { padding: 3px 10px; font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-bottom: max(3px, env(safe-area-inset-bottom)); }
}
</style>
