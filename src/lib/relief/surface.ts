import {
  AdditiveBlending, FramebufferTexture, DataTexture, LinearFilter, BufferAttribute, BufferGeometry, DynamicDrawUsage,
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OrthographicCamera,
  PlaneGeometry, Points, ShaderMaterial, TextureLoader, Vector2,
  VideoTexture, WebGLRenderer, WebGLRenderTarget, type Texture
} from 'three';
import { cameraVertex, cameraFragment, foldVertex, foldFragment, typeVertex, typeFragment } from './shaders';
import { Letters } from './letters';
import { Planes, type Action, type PlaneState, type Point } from './planes';
import { Gestures } from './gestures';
import { filmVertex, filmFragment } from './film';
import type { Hand } from './vision';

export async function createSurface(
  canvas: HTMLCanvasElement, onMove: () => void,
  changed: (state: PlaneState) => void = () => {},
  cue: (at?: Point) => void = () => {}
) {
  const atlas = await new TextureLoader().loadAsync('/relief/ascii.png');
  const renderer = new WebGLRenderer({ canvas, alpha: true, powerPreference: 'high-performance' });
  const camera = new OrthographicCamera(-1,1,1,-1,0,2);
  const density = new WebGLRenderTarget(1,1,{ depthBuffer: false });
  const ink = new WebGLRenderTarget(1,1,{ depthBuffer: false });
  // All nested filters reuse this single GPU snapshot, independent of how
  // many planes there are. No pixels are read back into JavaScript.
  let snapshot = new FramebufferTexture(1,1);
  const identity = new Vector2(1,1);
  const crop = new Vector2(1,1);
  const uniforms = {
    alphabet: { value: atlas },
    wake: { value: new DataTexture() },
    direct: { value: false },
    pointSize: { value: 1.5 },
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
  const raw = new Mesh(new PlaneGeometry(1,1), new ShaderMaterial({
    uniforms, vertexShader:cameraVertex, fragmentShader:cameraFragment, depthWrite:false, depthTest:false
  }));
  raw.frustumCulled = false;
  const fold = new Points(new BufferGeometry(), makeMaterial(foldVertex,foldFragment));
  const type = new Mesh(new InstancedBufferGeometry(), makeMaterial(typeVertex,typeFragment));
  fold.frustumCulled = type.frustumCulled = false;

  const planes = new Planes(changed);
  const gestures = new Gestures();
  let lastCue: Point | undefined;
  const filmUniforms = {
    crop: { value:crop }, live: { value:false }, source: { value:density.texture as Texture },
    extent: uniforms.extent, wake:uniforms.wake,
    original: { value:density.texture as Texture }, originalCrop:{ value:crop },
    hasVideo:{ value:false }, nested:{ value:false },
    origin: { value: new Vector2() }, bounds: { value: new Vector2() },
    tilt: { value: new Vector2() }, viewport: { value: new Vector2() },
    grabA: { value: new Vector2() }, grabB: { value: new Vector2() },
    turn: { value: 0 }, mode: { value: 0 }, tick: { value: 0 },
    selected: { value: 0 }, held: { value: 0 }, rim: { value: 0 }
  };
  const film = new Mesh(new PlaneGeometry(1,1),new ShaderMaterial({
    uniforms:filmUniforms, vertexShader:filmVertex, fragmentShader:filmFragment,
    transparent:true, depthWrite:false, depthTest:false
  }));
  film.frustumCulled = false;
  let video: VideoTexture | undefined;
  let letters: Letters;
  let offsets: InstancedBufferAttribute;
  let dirty = true;
  let firstMove = true;
  const pointers = new Map<number,Vector2>();
  const presses = new Map<number,{ start:Vector2; time:number; dragged:boolean; hit:boolean }>();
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
    presses.clear();
    gestures.clear();
    planes.resize(width,height);
    filmUniforms.viewport.value.set(canvas.width,canvas.height);
    ink.setSize(canvas.width,canvas.height);
    snapshot.dispose();
    snapshot = new FramebufferTexture(canvas.width,canvas.height);
    snapshot.minFilter = snapshot.magFilter = LinearFilter;
    uniforms.pointSize.value = pixels*(width<650 ? 1.75 : 2.12);
    focus.set(width/2,height/2);
    letters = new Letters(width,height);
    const { columns, rows } = letters;
    uniforms.grid.value.set(columns,rows);
    uniforms.extent.value.set(width,height);
    uniforms.portrait.value = aspect < .89 ? 1 : 0;
    density.setSize(2*columns, 2*rows);
    filmUniforms.wake.value.dispose();
    const wake = new DataTexture(new Uint8Array(columns*rows*4),columns,rows);
    wake.minFilter = wake.magFilter = LinearFilter;
    filmUniforms.wake.value = wake;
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
    const now = performance.now();
    const open = gestures.update(planes,frames,crop.x,crop.y,now);
    letters.hands(open,crop.x,crop.y,now);
    if (frames.length) moved();
  }

  function local(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    return new Vector2(e.clientX - rect.left, rect.bottom - e.clientY);
  }
  function action(name: Action) {
    planes.action(name);
    dirty = true;
  }
  function press(event: PointerEvent) {
    if (event.button !== 0 || presses.size>=2) return;
    canvas.setPointerCapture(event.pointerId);
    const at = local(event);
    pointers.set(event.pointerId,at);
    const time = performance.now();
    const hit = planes.grab(event.pointerId,at,time,false,true);
    presses.set(event.pointerId,{start:at,time,dragged:false,hit});
    if (presses.size>1) for (const down of presses.values()) down.dragged=true;
    if (!hit) letters.sweep(at,at);
    else canvas.style.cursor='grabbing';
    moved();
  }
  function move(event: PointerEvent) {
    const id = event.pointerId;
    const prior = pointers.get(id), down=presses.get(id);
    if (!down && event.pointerType === 'touch') return;
    const next = local(event);
    if (down && down.start.distanceToSquared(next)>36) down.dragged=true;
    if (planes.holding(id)) {
      planes.move(id,next,performance.now());
      if (planes.expanded && prior && down?.dragged) letters.sweep(prior,next);
    } else {
      const p = planes.pick(next);
      canvas.style.cursor = p && !p.cover ? (planes.corner(p,next) ? 'nwse-resize' : 'grab') : 'crosshair';
      if (prior && prior.distanceToSquared(next) > .16) {
        letters.sweep(prior,next);
        moved();
      }
    }
    pointers.set(id,next);
  }
  function release(event: PointerEvent) {
    const id = event.pointerId, down = presses.get(id);
    if (event.type==='pointerleave' && down && canvas.hasPointerCapture(id)) return;
    const now = performance.now();
    planes.release(id,now);
    if (down && event.type==='pointerup' && !down.dragged && now-down.time<370) {
      if (down.hit || planes.expanded) planes.action('next');
      else planes.action('add',down.start);
      dirty = true;
    }
    presses.delete(id);
    pointers.delete(id);
    canvas.style.cursor='crosshair';
  }
  function wheel(event: WheelEvent) {
    if (event.ctrlKey || !planes.top || planes.expanded) return;
    const rect=canvas.getBoundingClientRect();
    if (planes.pick({ x:event.clientX-rect.left,y:rect.bottom-event.clientY })!==planes.top) return;
    event.preventDefault();
    const step=Math.max(-.15,Math.min(.15,event.deltaY*.002));
    if (event.shiftKey) planes.scale(1,step);
    else planes.scale(Math.exp(-step));
    dirty=true;
  }
  function key(key: string) {
    if (key==='p') return action('add');
    if (key==='i') return action('nest');
    if (key==='f') return action('expand');
    if (key==='x') return action('close');
    if (key==='n') return action('next');
    if (key==='[' || key===']' || key==='r') {
      planes.scale(key==='[' ? .92 : key===']' ? 1.08 : 1, key==='r' ? .15 : 0);
      dirty=true;
      return;
    }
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

  let wakeStale = true;
  function uploadWake(moving: boolean) {
    const u = filmUniforms, texture = u.wake.value;
    if (moving || wakeStale || dirty || texture.version===0) {
      // Reuse the same spring displacement field to disturb the image on
      // each sheet, including when it has expanded over the entire frame.
      const data = texture.image.data as Uint8Array;
      for (let i=0,k=0;i<data.length;i+=4,k+=3) {
        data[i] = 128+Math.round(127*Math.tanh(letters.motion[k]/112));
        data[i+1] = 128+Math.round(127*Math.tanh(letters.motion[k+1]/112));
        data[i+2] = Math.round(letters.motion[k+2]*255);
        data[i+3] = 255;
      }
      texture.needsUpdate = true;
      wakeStale = false;
    }
  }

  function renderPlanes(now: number) {
    const u = filmUniforms;
    const [a,b] = planes.handles();
    u.grabA.value.set(a?.x ?? -100,a?.y ?? -100);
    u.grabB.value.set(b?.x ?? -100,b?.y ?? -100);
    u.tick.value = reduced.matches ? 0 : (now*.001)%4096;
    const source = video || density.texture;
    u.original.value = source;
    u.hasVideo.value = !!video;
    let inkIsBase = false;
    renderer.autoClear = false;
    for (const p of planes.layers) {
      const s = p.shown;
      const top = p===planes.top;
      if (!p.visible || s.width<.25 || s.height<.25) continue;
      if (p.parent) renderer.copyFramebufferToTexture(snapshot);
      const sample = p.parent ? snapshot : source;
      const region = p.parent ? identity : crop;
      if (p.filter===0) {
        // ASCII still uses the original instanced spring simulation. Only
        // rasterize it when requested, sharing the pass across root frames.
        if (p.parent || !inkIsBase) {
          uniforms.source.value = sample;
          uniforms.crop.value = region;
          uniforms.live.value = !!p.parent || !!video;
          renderer.setRenderTarget(ink);
          renderer.setClearColor(0x040506);
          renderer.clear();
          renderer.render(type,camera);
          renderer.setRenderTarget(null);
          uniforms.source.value = source;
          uniforms.crop.value = crop;
          uniforms.live.value = !!video;
          inkIsBase = !p.parent;
        }
        u.source.value = ink.texture;
      } else u.source.value = sample;
      u.nested.value = !!p.parent;
      u.crop.value = region;
      u.live.value = !!p.parent || !!video;
      u.origin.value.set(s.x,s.y);
      u.bounds.value.set(s.width,s.height);
      u.turn.value = s.angle;
      u.tilt.value.set(p.speed.x,p.speed.y);
      u.mode.value = p.filter-1;
      u.selected.value = Number(top);
      u.held.value = Number(top && !!planes.held);
      u.rim.value = p.cover ? 0 : p.born;
      film.material.uniformsNeedUpdate = true;
      renderer.render(film,camera);
    }
    renderer.autoClear = true;
  }

  let request = 0, previous = 0;
  function draw(now: number) {
    request = requestAnimationFrame(draw);
    if (document.hidden) return;
    if (!dirty && !video && now-previous < 1000/60 - .8) return;
    const dt = Math.min((now-previous)/1000,.045);
    previous = now;
    if (video) gestures.expire(planes,now);
    const ring = video && !planes.held ? gestures.snapCue(now) : undefined;
    const ready = ring && planes.pick(ring,0) ? ring : undefined;
    if (ready!==lastCue) { lastCue=ready; cue(ready); }
    const moving = letters.update(dt);
    if (moving) offsets.needsUpdate = true;
    if (!dirty && !video && reduced.matches && !moving && !planes.top) return;
    planes.advance(dt,reduced.matches,now);
    if (!video || planes.top) uploadWake(moving);
    else if (moving) wakeStale=true;
    if (!video) {
      if (!reduced.matches) uniforms.time.value += dt;
      if (planes.top) {
        uniforms.direct.value=false;
        renderer.setRenderTarget(density);
        renderer.setClearColor(0);
        renderer.render(fold,camera);
      }
      uniforms.direct.value=true;
      fold.material.uniformsNeedUpdate=true;
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x040506);
    renderer.render(video ? raw : fold,camera);
    if (planes.top) renderPlanes(now);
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
  canvas.addEventListener('wheel',wheel,{ ...options, passive:false });
  document.addEventListener('visibilitychange', () => {
    dirty = true;
    pointers.clear();
    presses.clear();
    gestures.clear();
    planes.cancel();
  },options);
  draw(performance.now());
  return {
    setVideo, reframe, hands, key, action,
    dispose() {
      events.abort();
      resize.disconnect();
      cancelAnimationFrame(request);
      fold.geometry.dispose();
      fold.material.dispose();
      type.geometry.dispose();
      type.material.dispose();
      density.dispose();
      ink.dispose();
      snapshot.dispose();
      raw.geometry.dispose();
      raw.material.dispose();
      film.geometry.dispose();
      film.material.dispose();
      filmUniforms.wake.value.dispose();
      atlas.dispose();
      video?.dispose();
      renderer.dispose();
    }
  };
}
