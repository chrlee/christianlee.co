<script lang="ts">
  import { onMount } from 'svelte';
  import { startVision } from '$lib/relief/vision';
  import type { createSurface } from '$lib/relief/surface';

  let canvas: HTMLCanvasElement;
  let video: HTMLVideoElement;
  let help: HTMLButtonElement;
  let surface: Awaited<ReturnType<typeof createSurface>> | undefined;
  let interacted = false;
  let tracking = false;
  let touch = false;
  let showingHelp = false;
  let camera: 'off' | 'requesting' | 'on' = 'off';
  let stream: MediaStream | undefined;
  let stopVision: (() => void) | undefined;
  let attempt = 0;
  let failure = '';
  let status = '';
  let noticeTimer: number;
  $: hint = camera === 'on'
    ? tracking ? 'Wave your hand to scatter the letters.' : 'Starting hand tracking…'
    : touch ? 'Sweep a finger through the letters.' : 'Move your cursor through the letters.';

  function notify(message: string, duration = 0) {
    clearTimeout(noticeTimer);
    status = message;
    if (duration) noticeTimer = window.setTimeout(() => status = '', duration);
  }

  function stopCamera() {
    attempt++;
    stopVision?.();
    stopVision = undefined;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    video.srcObject = null;
    camera = 'off';
    tracking = interacted = false;
    surface?.setVideo(null);
    notify('');
  }

  async function toggleCamera() {
    if (camera !== 'off') { stopCamera(); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      notify('Open this page directly in a secure browser tab to use the camera.');
      return;
    }
    const request = ++attempt;
    showingHelp = false;
    camera = 'requesting';
    notify('Allow camera access to begin. Video stays on this device.');
    try {
      const capture = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
      });
      if (request !== attempt) {
        capture.getTracks().forEach(track => track.stop());
        return;
      }
      stream = capture;
      capture.getVideoTracks()[0].onended = () => {
        if (request === attempt) stopCamera();
      };
      video.srcObject = capture;
      await video.play();
      if (request !== attempt) return;
      camera = 'on';
      surface?.setVideo(video);
      interacted = false;
      notify('');
      stopVision = startVision(video, {
        hands: points => {
          tracking = true;
          surface?.hands(points);
        },
        failed: () => {
          notify(touch ? 'Hand tracking unavailable. Brush the screen with your finger.' :
            'Hand tracking unavailable. Move your cursor through the letters.');
        }
      });
    } catch (error) {
      if (request !== attempt) return;
      stopCamera();
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError') {
        notify('Camera blocked. Allow access in your browser or use the letters here.', 8000);
      } else if (name === 'NotFoundError') {
        notify('No camera found. You can still brush through the letters.', 6500);
      } else {
        notify('Couldn’t start the camera. Close other camera apps and try again.', 6500);
      }
    }
  }

  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (showingHelp) { showingHelp = false; help.focus(); }
      else if (camera !== 'off') stopCamera();
    }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === '?') showingHelp = !showingHelp;
    if (event.key === ' ' && event.target instanceof HTMLButtonElement) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) {
      event.preventDefault();
      if (event.key !== ' ' || !event.repeat) surface?.key(event.key);
    }
  }

  onMount(() => {
    let disposed = false;
    touch = matchMedia('(pointer: coarse)').matches;
    async function init() {
      try {
        const { createSurface } = await import('$lib/relief/surface');
        if (disposed) return;
        const next = await createSurface(canvas, () => interacted = true);
        if (disposed) next.dispose();
        else surface = next;
      } catch {
        failure = 'The interactive surface needs WebGL 2. Try a browser with hardware acceleration.';
      }
    }
    function lost() {
      stopCamera();
      failure = 'Graphics interrupted. Reload the page to restart.';
    }
    void init();
    canvas.addEventListener('webglcontextlost', lost);
    window.addEventListener('pagehide', stopCamera);
    return () => {
      disposed = true;
      window.removeEventListener('pagehide', stopCamera);
      canvas.removeEventListener('webglcontextlost', lost);
      stopCamera();
      surface?.dispose();
    };
  });
</script>

<svelte:head>
  <title>relief — christian lee</title>
  <link rel="preload" as="image" href="/relief/ascii.png" />
</svelte:head>
<svelte:window on:keydown={keys} />

<div class="studio">
  <video bind:this={video} on:resize={() => surface?.reframe()} playsinline muted aria-hidden="true"></video>
  <canvas bind:this={canvas} on:pointerdown={() => showingHelp = false}
    aria-label="Relief. Move through the characters with the arrow keys. Press space to scatter them, or enable the camera and wave your hands."></canvas>

  <button class="camera" class:running={camera === 'on'} on:click={toggleCamera}
    disabled={!surface || !!failure} aria-pressed={camera === 'on'}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3.8 6.8h3.5L9.2 4h5.6l1.9 2.8h3.5a1.8 1.8 0 0 1 1.8 1.8v9.2a1.8 1.8 0 0 1-1.8 1.8H3.8A1.8 1.8 0 0 1 2 17.8V8.6a1.8 1.8 0 0 1 1.8-1.8Z"/>
      <circle cx="12" cy="13" r="3.9" />
    </svg>
    {camera === 'on' ? 'stop camera' : camera === 'requesting' ? 'cancel' : 'use camera'}
  </button>

  {#if showingHelp}
    <aside id="guide" aria-label="Using relief">
      <h2>relief</h2>
      <p>Turn on your camera and move one or both hands through the letters. A quick flick sends them flying. Hold still to let the image reform.</p>
      <p>You can also use a mouse, touch or the arrow keys. Press space for a burst.</p>
      <p class="note">Video stays on your device. Press Escape to close this guide or stop the camera.</p>
      <a href="/relief/vision/credits.txt" target="_blank" rel="noreferrer">credits</a>
    </aside>
  {/if}

    <button class="icon" bind:this={help} aria-label={showingHelp ? 'Close guide' : 'How to interact'}
      title="How to interact" aria-expanded={showingHelp} aria-controls="guide" on:click={() => showingHelp = !showingHelp}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9.4"/>
        {#if showingHelp}
          <path d="m9 9 6 6m0-6-6 6"/>
        {:else}
          <path d="M9.3 9.3a2.75 2.75 0 1 1 4.2 2.3c-1.2.7-1.5 1.1-1.5 2.1M12 16.6v.1"/>
        {/if}
      </svg>
    </button>

  <div class="notice" role="status" class:quiet={interacted && !status && !failure}>
    {failure || (showingHelp ? '' : status || (surface ? hint : ''))}
  </div>
</div>

<style>
  .studio {
    --bottom: calc(clamp(.85rem, 2.8vh, 2rem) + env(safe-area-inset-bottom));
    --accent: #ff8056;
    position: fixed;
    inset: 0;
    background: #040506;
    color: #eeeae4;
    font-family: NebulaSansRegular, Helvetica, sans-serif;
    font-weight: 500;
    user-select: none;
  }
  .studio video { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
  canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
  :global(.in-relief .site-name) { text-shadow: 0 1px 6px #0009; }
  button {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: .55rem;
    background: none;
    border: 0;
    color: inherit;
    min-height: 44px;
    padding: 0;
    cursor: pointer;
    letter-spacing: -.025em;
    font-size: .975rem;
    transition: color 150ms, background 150ms;
    -webkit-tap-highlight-color: transparent;
  }
  svg { width: 1.3rem; height: 1.3rem; fill: none; stroke: currentColor; stroke-width: 1.55; stroke-linejoin: round; stroke-linecap: round; }
  .camera {
    position: absolute;
    top: calc(clamp(18px, 2.6vh, 30px) + env(safe-area-inset-top) - 7px);
    right: calc(var(--page-gutter) + env(safe-area-inset-right));
    border-radius: 50px;
    border: 1px solid #ebe7df52;
    background: #10101159;
    backdrop-filter: blur(10px);
    padding: .5rem .95rem;
    font-size: .91rem;
    min-height: 38px;
  }
  .camera svg { width: 1.075rem; height: 1.075rem; }
  .camera.running svg { color: var(--accent); }
  .camera:hover { background: #ffffff20; }
  .icon {
    position: absolute;
    bottom: var(--bottom);
    left: calc(var(--page-gutter) + env(safe-area-inset-left) - 12px);
    width: 44px;
    opacity: .77;
    filter: drop-shadow(0 1px 4px #000);
  }
  .icon:hover, .icon:focus-visible { opacity: 1; }
  .notice {
    position: absolute;
    bottom: calc(var(--bottom) + 22px);
    left: 50%; transform: translate(-50%, 50%);
    width: max-content; max-width: calc(100vw - 7rem);
    text-align: center; text-wrap: balance;
    text-shadow: 0 1px 5px #000, 0 0 9px #000;
    pointer-events: none;
    font-size: .93rem; line-height: 1.35;
    letter-spacing: -.018em;
    transition: opacity .45s ease;
  }
  .notice.quiet { transition-delay: 2.3s; opacity: 0; }
  aside {
    position: absolute;
    bottom: calc(var(--bottom) + 3.5rem);
    left: calc(var(--page-gutter) + env(safe-area-inset-left));
    width: min(21rem, 100vw - 2 * var(--page-gutter));
    max-height: calc(100dvh - 10rem); overflow-y: auto;
    padding: 1.35rem;
    background: #131314d9;
    backdrop-filter: blur(24px);
    border: 1px solid #ffffff21;
    border-radius: 1rem;
    line-height: 1.36;
    letter-spacing: -.015em;
  }
  aside h2 { font: inherit; font-size: 1.25rem; letter-spacing: -.035em; }
  aside p { margin-top: .8rem; }
  .note, aside a { font-size: .88rem; color: #c3c1bb; }
  aside a { display: inline-block; margin-top: 1rem; text-decoration: underline; text-underline-offset: 3px; }
  @media(max-width: 38rem) {
    .camera { min-height: 40px; }
    .notice { font-size: .845rem; }
  }
</style>
