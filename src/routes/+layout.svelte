<script lang="ts">
  import { page } from '$app/stores';
  import { onMount } from 'svelte';
  import '../shell.css';

  $: inWork = $page.url.pathname.startsWith('/portfolio/');
  $: inRelief = $page.url.pathname.startsWith('/relief/');
  onMount(() => { if (!inRelief) void import('$lib/art/study'); });
</script>

<div class="site" class:in-work={inWork} class:in-relief={inRelief}>
  <header class="site-name"><h1><a href="/" data-sveltekit-reload={inRelief} aria-label="christian lee, artwork">christian lee</a></h1></header>
  <main aria-label={inWork ? 'Professional work' : 'Artwork'}>
    {#if !inRelief}
      <div id="field" tabindex={inWork ? -1 : 0} inert={inWork} role="group" aria-label="Interactive particle artwork by christian lee. Move to change the medium. Drag to scatter grains. Tilt your phone to pull the whole field toward the lowered edge and shift its medium. If motion access is required, tap the artwork to enable it. Use arrow keys to brush and Space to pause or resume.">
        <canvas aria-label="A cloud of loose grains drifts across a dark field."></canvas>
      </div>
      <span id="hint" role="status"></span>
    {/if}
    <div class:work-content={inWork}>
      <slot />
    </div>
  </main>
  {#if !inRelief}
  <nav class="site-links" aria-label="Site links">
    {#if !inWork}
      <a href="/relief/" data-sveltekit-reload aria-label="Relief, interactive camera artwork" title="Relief">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/>
          <circle cx="12" cy="12" r="4"/>
        </svg>
      </a>
    {/if}
    <a href="https://linkedin.com/in/cjle" aria-label="christian lee on LinkedIn" title="LinkedIn">
      <svg width="16" height="16" viewBox="8 8 56 56" fill="currentColor" aria-hidden="true"><path d="M62,62 L51.315625,62 L51.315625,43.8021149 C51.315625,38.8127542 49.4197917,36.0245323 45.4707031,36.0245323 C41.1746094,36.0245323 38.9300781,38.9261103 38.9300781,43.8021149 L38.9300781,62 L28.6333333,62 L28.6333333,27.3333333 L38.9300781,27.3333333 L38.9300781,32.0029283 C38.9300781,32.0029283 42.0260417,26.2742151 49.3825521,26.2742151 C56.7356771,26.2742151 62,30.7644705 62,40.051212 L62,62 Z M16.349349,22.7940133 C12.8420573,22.7940133 10,19.9296567 10,16.3970067 C10,12.8643566 12.8420573,10 16.349349,10 C19.8566406,10 22.6970052,12.8643566 22.6970052,16.3970067 C22.6970052,19.9296567 19.8566406,22.7940133 16.349349,22.7940133 Z M11.0325521,62 L21.769401,62 L21.769401,27.3333333 L11.0325521,27.3333333 L11.0325521,62 Z"/></svg>
    </a>
    <a id="open-work" href={inWork ? '/' : '/portfolio/'} class:active={inWork}
      aria-label={inWork ? 'Return to artwork' : 'Professional work'}
      title={inWork ? 'Return to artwork' : 'Professional work'}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="2.75" y="7" width="18.5" height="13.5" rx="2"/>
        <path d="M8.5 7V5.6c0-1 .8-1.8 1.8-1.8h3.4c1 0 1.8.8 1.8 1.8V7M3 12.2c5.4 2.1 12.6 2.1 18 0M12 12.9v2.3"/>
      </svg>
    </a>
  </nav>
  {/if}
</div>
