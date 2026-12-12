<script lang="ts">
  import { onMount } from 'svelte';
  import { startVision } from './vision';
  import { filters, type PlaneState, type Point, type Action } from './planes';
  import type { createSurface } from './surface';

  export let interactive: boolean;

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
  let snapCue: Point | undefined;
  let opening: [Point,Point] | undefined;
  let plane: PlaneState = { count:0, filter:0, depth:0, held:0 };
  $: active = !!(plane.count || plane.depth);
  $: byHand = camera === 'on' && tracking;
  $: hint = camera === 'on' && !tracking ? 'Starting hand tracking…'
    : opening ? 'Pull your hands apart.'
    : plane.held === 2 ? 'Spread to resize. Twist to rotate.'
    : plane.held ? 'Move to drag. Release to leave it here.'
    : plane.count ? (byHand ? 'Snap inside a frame to enter it.' : 'Tap a frame to change its filter. Use the expand button to enter.')
    : plane.depth ? (byHand ? 'Open another frame or snap to go back.' : 'Tap to add another frame. Tap back to return.')
    : byHand ? 'Hands close together. Pinch thumb and index on each hand, then pull apart.'
    : '';

  // The layout keeps the canvas and composition alive behind the work pages.
  // Leaving the artwork also cancels any outstanding camera permission request.
  $: if (!interactive && video) {
    showingHelp = false;
    surface?.cancelInput();
    if (camera !== 'off') stopCamera();
    else notify('');
  }

  function act(name: Action) {
    showingHelp = false;
    surface?.action(name);
  }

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
            'Hand tracking unavailable. Move your cursor across the image.');
        }
      });
    } catch (error) {
      if (request !== attempt) return;
      stopCamera();
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError') {
        notify('Camera blocked. Allow access in your browser or keep exploring without it.', 8000);
      } else if (name === 'NotFoundError') {
        notify('No camera found. You can still interact with the artwork.', 6500);
      } else {
        notify('Couldn’t start the camera. Close other camera apps and try again.', 6500);
      }
    }
  }

  function keys(event: KeyboardEvent) {
    if (!interactive) return;
    if (event.key === 'Escape') {
      if (showingHelp) { showingHelp = false; help.focus(); }
      else if (plane.depth) act('back');
      else if (plane.count) act('close');
      else if (camera !== 'off') stopCamera();
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === '?') showingHelp = !showingHelp;
    if (showingHelp) return;
    if (['p','f','x','n','[',']','r'].includes(event.key)) {
      if (!event.repeat || ['[',']','r'].includes(event.key)) surface?.key(event.key);
      return;
    }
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
        const { createSurface } = await import('./surface');
        if (disposed) return;
        const next = await createSurface(canvas, () => interacted = true, nextPlane => plane = nextPlane, at => snapCue = at,
          pair => opening = pair);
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

<svelte:window on:keydown={keys} />

<div class="studio" inert={!interactive}>
  <video bind:this={video} on:resize={() => surface?.reframe()} playsinline muted aria-hidden="true"></video>
  <canvas bind:this={canvas} on:pointerdown={() => showingHelp = false}
    aria-label="Interactive artwork. Press P to open a filter frame, F to enter, Escape to go back, or question mark for controls."></canvas>

  {#if interactive}
    {#if opening && camera === 'on'}
      <svg class="spread" aria-hidden="true">
        <line x1={opening[0].x} y1={opening[0].y} x2={opening[1].x} y2={opening[1].y} stroke-dasharray="2 5" />
        {#each opening as point}
          <circle cx={point.x} cy={point.y} r="9"/>
          <circle cx={point.x} cy={point.y} r="1.5" fill="currentColor"/>
        {/each}
      </svg>
    {:else if snapCue && camera === 'on'}
      <span class="ready" aria-hidden="true" style:left={snapCue.x + 'px'} style:bottom={snapCue.y + 'px'}></span>
    {/if}
    <button class="camera" class:running={camera === 'on'} on:click={toggleCamera}
      disabled={!surface || !!failure} aria-pressed={camera === 'on'}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3.8 6.8h3.5L9.2 4h5.6l1.9 2.8h3.5a1.8 1.8 0 0 1 1.8 1.8v9.2a1.8 1.8 0 0 1-1.8 1.8H3.8A1.8 1.8 0 0 1 2 17.8V8.6a1.8 1.8 0 0 1 1.8-1.8Z"/>
        <circle cx="12" cy="13" r="3.9" />
      </svg>
      {camera === 'on' ? 'stop camera' : camera === 'requesting' ? 'cancel' : 'open camera'}
    </button>

    {#if showingHelp}
      <aside id="guide" aria-label="How to interact">
        <h2>on screen</h2>
        <p>Brush through the particles. Click or tap empty space to open a frame. Tap a frame to change the filter or drag a corner to resize and rotate it.</p>
        <p>Slide frames across one another to mix their filters. Expand a frame to enter it and open more frames.</p>
        <h2>with the camera</h2>
        <p>Bring your hands close together. Pinch thumb and index finger on each hand. When a line connects them, pull apart to open a frame.</p>
        <p>Pinch with one hand to move a frame. Grab two separate points to resize or rotate it. Wave through the image to scatter it.</p>
        <p>Touch thumb to middle finger inside a frame. When the ring appears, snap to enter. Snap outside the frames or tap back to return.</p>
        <p class="note">P adds a frame, N changes its filter, F enters, Esc goes back and X closes a frame. Use [ and ] to resize, R to rotate and arrow keys to brush.</p>
        <p class="note">Video stays on this device. Snaps use motion only.</p>
        <a href="/artwork/vision/credits.txt" target="_blank" rel="noreferrer">credits</a>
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

    {#if active && !showingHelp}
      <div class="actions" role="group" aria-label="Filter frames">
        {#if plane.depth}
          <button class="back" aria-label={'Go back one view, depth ' + plane.depth} title="Go back one view (Esc)" on:click={() => act('back')}>
            back <span>{plane.depth}</span>
          </button>
        {/if}
        <button aria-label="Open a filter frame" title="Open a filter frame (P)" disabled={!surface || !!failure} on:click={() => act('add')}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2.5" y="4.5" width="19" height="15" rx="1"/>
            <path d="M8.5 12h7M12 8.5v7"/>
          </svg>
        </button>
        <button class="switch" aria-label={'Change filter, currently ' + filters[plane.filter]} title="Change filter (N)" on:click={() => act('next')}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {#if plane.filter === 0}
              <path d="M2 7h5m-5 5h5m-5 5h5M12 4l-2 16m9-16-2 16M9 9h13M8 15h13"/>
            {:else if plane.filter === 1}
              <path d="M2 7c7 0 7-4 10-4s3 4 10 4M2 12c7 0 7-4 10-4s3 4 10 4M2 17c7 0 7-4 10-4s3 4 10 4M2 22c7 0 7-4 10-4s3 4 10 4"/>
            {:else if plane.filter === 2}
              <path d="M5 5h.1M12 5h.1M19 5h.1M5 12h.1M12 12h.1M19 12h.1M5 19h.1M12 19h.1M19 19h.1" stroke-width="3.8" stroke="#ff8056"/>
            {:else if plane.filter === 3}
              <circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor"/>
            {:else}
              <path d="M2 4h4m5 0h8M6 8h6m4 0h6M2 12h11m5 0h2M3 16h2m4 0h7m3 0h3M5 20h6m3 0h5" stroke-width="2"/>
            {/if}
          </svg>
          {filters[plane.filter]}
        </button>
        {#if plane.count}
          <button aria-label="Enter frame" title="Enter frame (F)" on:click={() => act('expand')}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/>
            </svg>
          </button>
          <button aria-label="Close frame" title="Close frame (X)" on:click={() => act('close')}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 5 14 14M5 19 19 5"/></svg>
          </button>
        {/if}
      </div>
    {/if}

    {#if !showingHelp && (failure || status || hint)}
      {#key hint}
        <div class="notice" role="status" class:raised={active} class:quiet={(interacted || active) && !opening && !status && !failure}>
          {failure || status || hint}
        </div>
      {/key}
    {/if}
  {/if}
</div>

<style>
  .studio {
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
  .studio[inert] { z-index: -1; pointer-events: none; opacity: .66; }
  @media (prefers-reduced-motion: no-preference) {
    .studio { transition: opacity 240ms ease; }
  }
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
  .spread {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    transform: scaleY(-1);
    pointer-events: none;
    color: #ffad75;
    filter: drop-shadow(0 1px 2px #130803);
  }
  .ready {
    position: absolute;
    pointer-events: none;
    width: 26px;
    height: 26px;
    transform: translate(-50%, 50%);
    border: 1.5px solid #ffad75;
    border-radius: 50%;
    box-shadow: 0 0 0 1px #13080396, inset 0 0 0 1px #13080396;
  }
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
  .actions {
    position: absolute;
    bottom: var(--bottom);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    filter: drop-shadow(0 1px 4px #0009);
    background: #0e0f11bb;
    border: 1px solid #ebe7df38;
    backdrop-filter: blur(14px);
    border-radius: 30px;
  }
  .actions button { min-width: 44px; }
  .actions .back { gap: .35rem; padding: 0 .4rem 0 1rem; font-size: .91rem; }
  .actions .back span { color: #ffab83; font-size: .82rem; font-variant-numeric: tabular-nums; }
  .actions .switch { gap: .44rem; padding: 0 .7rem; font-size: .91rem; }
  .switch svg { width: 1rem; height: 1rem; }
  .actions button:hover { color: #ffab83; }
  .actions button:focus-visible { border-radius: 24px; }
  .notice {
    position: absolute;
    bottom: calc(var(--bottom) + 22px);
    left: 50%; transform: translate(-50%, 50%);
    width: max-content; max-width: calc(100vw - 14rem);
    text-align: center; text-wrap: balance;
    text-shadow: 0 1px 5px #000, 0 0 9px #000;
    pointer-events: none;
    font-size: .93rem; line-height: 1.35;
    letter-spacing: -.018em;
    color: #e1e0dc;
  }
  .notice.quiet { animation: fade 450ms 4s forwards; }
  @keyframes fade { to { opacity: 0; } }
  .notice.raised { bottom: calc(var(--bottom) + 4.6rem); }
  @media(max-width: 36rem) {
    .actions { bottom: calc(var(--bottom) + 3.25rem); }
    .notice { bottom: calc(var(--bottom) + 4.6rem); max-width: calc(100vw - 3rem); }
    .notice.raised { bottom: calc(var(--bottom) + 7.9rem); }
  }
  aside {
    position: absolute;
    z-index: 2;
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
  aside p + h2 { margin-top: 1.25rem; }
  aside p { margin-top: .8rem; }
  .note, aside a { font-size: .88rem; color: #c3c1bb; }
  aside a { display: inline-block; margin-top: 1rem; text-decoration: underline; text-underline-offset: 3px; }
  @media(max-width: 25rem) {
    .actions .back { padding: 0 .14rem 0 .72rem; }
    .actions button { min-width: 39px; }
    .actions .switch { padding: 0 .28rem; }
  }
  @media(max-width: 22rem) {
    .actions .switch { font-size: 0; gap: 0; }
  }
  @media(max-width: 38rem) {
    .camera { min-height: 40px; }
    .notice { font-size: .845rem; }
  }
</style>
