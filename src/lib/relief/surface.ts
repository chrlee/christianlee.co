import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage,
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OrthographicCamera,
  PlaneGeometry, Points, ShaderMaterial, TextureLoader, Vector2,
  VideoTexture, WebGLRenderer, WebGLRenderTarget, type Texture
} from 'three';
import { foldVertex, foldFragment, typeVertex, typeFragment } from './shaders';
import { Letters } from './letters';
import type { Hand } from './vision';

export async function createSurface(canvas: HTMLCanvasElement, onMove: () => void) {
  const atlas = await new TextureLoader().loadAsync('/relief/ascii.png');
  const renderer = new WebGLRenderer({ canvas, alpha: false, powerPreference: 'high-performance' });
  const camera = new OrthographicCamera(-1,1,1,-1,0,2);
  const density = new WebGLRenderTarget(1,1,{ depthBuffer: false });
  const crop = new Vector2(1,1);
  const uniforms = {
    alphabet: { value: atlas },
    source: { value: density.texture as Texture },
    grid: { value: new Vector2() },
    crop: { value: crop },
    extent: { value: new Vector2() },
    live: { value: false },
    portrait: { value: 0 },
    time: { value: 0 }
  };
  const makeMaterial = (vertexShader: string, fragmentShader: string) =>
    new ShaderMaterial({
      vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false,
      transparent: true, blending: AdditiveBlending
    });
  const fold = new Points(new BufferGeometry(), makeMaterial(foldVertex,foldFragment));
  const type = new Mesh(new InstancedBufferGeometry(), makeMaterial(typeVertex,typeFragment));
  fold.frustumCulled = type.frustumCulled = false;

  let video: VideoTexture | undefined;
  let letters: Letters;
  let offsets: InstancedBufferAttribute;
  let dirty = true;
  let firstMove = true;
  const pointers = new Map<number,Vector2>();
  const focus = new Vector2();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  function reframe() {
    const width = Math.max(1,canvas.clientWidth), height = Math.max(1,canvas.clientHeight);
    const aspect = width/height;
    const source = video?.image as HTMLVideoElement | undefined;
    if (source && source.videoWidth) {
      const ratio = source.videoWidth/source.videoHeight;
      crop.set(-Math.min(1,aspect/ratio), Math.min(1,ratio/aspect));
    } else crop.set(1,1);

    const pixels = Math.min(window.devicePixelRatio,2.5,2600/Math.max(width,height));
    renderer.setSize(Math.round(width*pixels),Math.round(height*pixels),false);
    pointers.clear();
    focus.set(width/2,height/2);
    letters = new Letters(width,height);
    const { columns, rows } = letters;
    uniforms.grid.value.set(columns,rows);
    uniforms.extent.value.set(width,height);
    uniforms.portrait.value = aspect < .89 ? 1 : 0;
    density.setSize(2*columns, 2*rows);
    type.geometry.dispose();
    const plane = new PlaneGeometry(1,1);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.index);
    geometry.setAttribute('position',plane.attributes.position);
    geometry.setAttribute('uv',plane.attributes.uv);
    geometry.setAttribute('cell',new InstancedBufferAttribute(letters.cells,3));
    offsets = new InstancedBufferAttribute(letters.motion,3).setUsage(DynamicDrawUsage);
    geometry.setAttribute('motion',offsets);
    geometry.instanceCount = columns*rows;
    type.geometry = geometry;

    fold.geometry.dispose();
    fold.geometry = new BufferGeometry();
    if (!video) {
      // A repeatable sampling pattern prevents flicker from frame to frame.
      const points = new Float32Array(columns*rows*16*3);
      let seed = 127;
      for (let i=0;i<points.length;i++) {
        seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
        points[i] = (seed/2147483648-1)*(i%3 === 1 ? Math.PI : 1);
      }
      fold.geometry.setAttribute('position', new BufferAttribute(points,3));
    }
    dirty = true;
  }

  function setVideo(source: HTMLVideoElement | null) {
    video?.dispose();
    video = source ? new VideoTexture(source) : undefined;
    uniforms.source.value = video || density.texture;
    uniforms.live.value = !!video;
    firstMove = true;
    reframe();
  }

  function moved() {
    if (firstMove) { firstMove = false; onMove(); }
  }
  function hands(frames: Hand[]) {
    if (!video) return;
    letters.hands(frames,crop.x,crop.y,performance.now());
    if (frames.length) moved();
  }

  function local(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    return new Vector2(e.clientX - rect.left, rect.bottom - e.clientY);
  }
  function press(event: PointerEvent) {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    const at = local(event);
    pointers.set(event.pointerId,at);
    letters.sweep(at,at);
    moved();
  }
  function move(event: PointerEvent) {
    const prior = pointers.get(event.pointerId);
    if (!prior && event.pointerType === 'touch') return;
    const next = local(event);
    if (prior && prior.distanceToSquared(next) > .16) {
      letters.sweep(prior,next);
      moved();
    }
    pointers.set(event.pointerId,next);
  }
  function release(event: PointerEvent) {
    pointers.delete(event.pointerId);
  }

  function key(key: string) {
    const next = focus.clone();
    const step = Math.min(48, letters.width*.065);
    next.x += step*(Number(key === 'ArrowRight')-Number(key === 'ArrowLeft'));
    next.y += step*(Number(key === 'ArrowUp')-Number(key === 'ArrowDown'));
    next.x = Math.max(0,Math.min(letters.width,next.x));
    next.y = Math.max(0,Math.min(letters.height,next.y));
    letters.sweep(focus,next);
    focus.copy(next);
    moved();
  }

  let request = 0, previous = 0;
  function draw(now: number) {
    request = requestAnimationFrame(draw);
    if (document.hidden) return;
    if (!dirty && !video && now-previous < 1000/60 - .8) return;
    const dt = Math.min((now-previous)/1000,.045);
    previous = now;
    const moving = letters.update(dt);
    if (moving) offsets.needsUpdate = true;
    if (!video && (dirty || !reduced.matches)) {
      if (!reduced.matches) uniforms.time.value += dt;
      renderer.setRenderTarget(density);
      renderer.setClearColor(0);
      renderer.render(fold,camera);
    } else if (!dirty && !video && !moving) return;
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x040506);
    renderer.render(type,camera);
    dirty = false;
  }

  reframe();
  const resize = new ResizeObserver(reframe);
  resize.observe(canvas);
  const events = new AbortController();
  const options = { signal: events.signal };
  canvas.addEventListener('pointerdown',press,options);
  canvas.addEventListener('pointermove',move,options);
  canvas.addEventListener('pointerup',release,options);
  canvas.addEventListener('pointerleave',release,options);
  canvas.addEventListener('pointercancel',release,options);
  canvas.addEventListener('lostpointercapture',release,options);
  document.addEventListener('visibilitychange', () => { dirty = true; pointers.clear(); }, options);
  draw(performance.now());
  return {
    setVideo, reframe, hands, key,
    dispose() {
      events.abort();
      resize.disconnect();
      cancelAnimationFrame(request);
      fold.geometry.dispose();
      fold.material.dispose();
      type.geometry.dispose();
      type.material.dispose();
      density.dispose();
      atlas.dispose();
      video?.dispose();
      renderer.dispose();
    }
  };
}
