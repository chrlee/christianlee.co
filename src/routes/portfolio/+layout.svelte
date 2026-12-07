<script lang="ts">
  import { page } from '$app/stores';

  const sections: Record<string, string> = {
    shopbop: 'Shopbop',
    amazon: 'Amazon',
    'perlin-noise': 'perlin noise'
  };
  $: parts = $page.url.pathname.split('/').filter(Boolean);
  $: section = sections[parts[2]];
</script>

<svelte:head><title>{section || 'Work'} — christian lee</title></svelte:head>

{#if section}
  <div class="trail">
    <a href="/portfolio/">Work</a>
    <span aria-hidden="true">/</span>
    <span>{section}</span>
  </div>
{/if}
<slot />

<style>
  .trail { display:flex; align-items:center; gap:.75rem; margin:0 0 1.6rem; font-size:.95rem; }
  .trail a { color:#f2f0eb; text-underline-offset:.24em; }
  .trail span { color:#c1bdb6; }
</style>
