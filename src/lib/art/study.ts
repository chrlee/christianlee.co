import { ParticleCurrent, type Point } from './current';
import { createSurface, createGrainFallback, type DrawSurface } from './surface';

const field = document.querySelector<HTMLElement>('#field')!;
let canvas = field.querySelector('canvas')!;
const hint = document.querySelector<HTMLElement>('#hint')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(any-pointer: coarse)').matches;
const flow = new ParticleCurrent();
const clamp = (n: number) => Math.max(-1, Math.min(1, n));
let x = 0, y = 0, targetX = 0, targetY = 0;
let paused = reduced.matches, frame = 0, lastTime: number | null = null, accumulator = 0;
const tiltSupported = coarse && window.isSecureContext && !!window.DeviceOrientationEvent;
type TiltOrigin = Point & { angle: number; beta: number; gamma: number };
let origin: TiltOrigin | null = null;
let tiltActive = false;
let motionPermission = 'unknown';
let tap: (Point & { hadTilt: boolean }) | null = null;
let crop = [1, 1];
let draw: DrawSurface | null = null;
let previous: Point | null = null;
let pointerId: number | null = null;
let radius = {x:.075, y:.075};
const atlas = new Image();
atlas.src = '/material-grains.webp';
function useGrains() {
  const replacement = canvas.cloneNode(false) as HTMLCanvasElement;
  canvas.replaceWith(replacement); canvas = replacement;
  draw = createGrainFallback(canvas,atlas);
}
atlas.decode().then(() => {
  try { draw = createSurface(canvas,atlas); } catch { draw = null; }
  if (!draw) useGrains();
  else canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); useGrains(); resize(); });
  resize();
}).catch(() => { hint.textContent='The material textures could not load. Refresh to retry.'; });

// Pigment sits at the center. Each quadrant connects it to two corner media.
// A given position always produces the same weights, even after minutes of flow.
function surfaceWeights(x: number, y: number) {
  const radius = Math.max(Math.abs(x), Math.abs(y));
  if (radius === 0) return [1, 0, 0, 0, 0];
  const reach = radius * radius * (3 - 2 * radius);
  const u = (1 + x / radius) / 2, v = (1 + y / radius) / 2;
  return [1-reach, reach*u*(1-v), reach*u*v, reach*(1-u)*(1-v), reach*(1-u)*v];
}
function schedule() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(render);
}
function render(now: number) {
  frame = 0;
  if (document.hidden || !draw) return;
  const dt = lastTime === null ? 1/30 : Math.min((now-lastTime)/1000, .12);
  lastTime = now;
  const ease = reduced.matches ? 1 : 1-Math.exp(-dt/.16);
  x += (targetX-x)*ease; y += (targetY-y)*ease;
  if (Math.abs(targetX-x)+Math.abs(targetY-y) < .0005) {x=targetX; y=targetY;}
  const weights = surfaceWeights(x,y);
  flow.setMedium(weights);
  if (!paused) {
    accumulator += dt;
    while (accumulator >= 1/60) {flow.step(1/60); accumulator -= 1/60;}
  }
  draw(flow,crop,weights);
  if (!paused || x !== targetX || y !== targetY) schedule();
}
function resize() {
  const w = Math.max(1,field.clientWidth), h = Math.max(1,field.clientHeight);
  const dpr = Math.min(devicePixelRatio || 1, 1.5, 1800/Math.max(w,h));
  canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
  crop = [Math.max(.48, Math.min(1,w/h/1.48)), Math.max(.70,Math.min(1,1.66*h/w))];
  const reach = Math.max(30, Math.min(100, Math.min(w,h)*.15));
  radius = {x:reach*crop[0]/w, y:reach*crop[1]/h};
  release();
  schedule();
}
function setPaused(value: boolean) {
  release();
  paused = value; lastTime = null; accumulator = 0;
  schedule();
}
reduced.addEventListener('change',e => setPaused(e.matches));
setPaused(paused);
new ResizeObserver(resize).observe(field); resize();
document.addEventListener('visibilitychange',() => {
  release();
  origin=null;
  cancelAnimationFrame(frame);frame=0;lastTime=null;schedule();
});
function aim(a: number,b: number) {targetX=clamp(a);targetY=clamp(b);schedule();}
function world(a: number,b: number) {
  return {x:.5+a*crop[0]/2, y:.5+b*crop[1]/2};
}
function inputPoint(e: PointerEvent) {
  const rect = field.getBoundingClientRect();
  aim((e.clientX-rect.left)/rect.width*2-1,(e.clientY-rect.top)/rect.height*2-1);
  return world(targetX,targetY);
}
function release() {
  previous=null; pointerId=null; tap=null;
}
field.addEventListener('pointermove',e=>{
  if(field.inert || (tiltActive && pointerId===null) || e.isPrimary===false || (pointerId!==null && pointerId!==e.pointerId)) return;
  if(tap && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>8) tap=null;
  const point=inputPoint(e);
  if(!paused && previous) flow.brush(previous,point,radius,pointerId===null ? .65 : 2.8);
  previous=point;
});
field.addEventListener('pointerdown',e=>{
  if(field.inert || e.isPrimary===false || (e.button!==undefined && e.button!==0)) return;
  const hadTilt=tiltActive;
  origin=null;
  release();
  pointerId=e.pointerId;
  if(tiltSupported && e.pointerType==='touch') tap={x:e.clientX,y:e.clientY,hadTilt};
  field.setPointerCapture(pointerId);
  previous=inputPoint(e);
  if(!paused) flow.brush(previous,previous,radius,2.4,true);
});
field.addEventListener('pointerup',e=>{
  if(field.inert || e.pointerId!==pointerId) return;
  const gesture=tap;
  release();
  if(gesture && Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)<=8) {
    if(gesture.hadTilt) stopTilt();
    else enableTilt();
  }
});
for (const type of ['pointercancel','lostpointercapture'] as const) {
  field.addEventListener(type,e=>{if(e.pointerId===pointerId) release();});
}
field.addEventListener('pointerleave',()=>{if(pointerId===null) previous=null;});
window.addEventListener('blur',release);
new MutationObserver(()=>{
  if(pointerId!==null && field.hasPointerCapture(pointerId)) field.releasePointerCapture(pointerId);
  release();
  origin=null;
  // Keep the current material when switching from the artwork to a work page.
  if(field.inert) { targetX=x; targetY=y; }
}).observe(field, {attributes:true, attributeFilter:['inert']});
field.addEventListener('keydown',e=>{
  if(field.inert) return;
  if(e.code==='Space'){
    e.preventDefault();
    if(!e.repeat) setPaused(!paused);
    return;
  }
  const directions: Record<string, number[] | undefined> = {ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowUp:[0,-.2],ArrowDown:[0,.2],Home:[-targetX,-targetY]};
  const direction = directions[e.key];
  if(direction){
    e.preventDefault();
    if(tiltActive)stopTilt();
    const from=world(targetX,targetY);
    aim(targetX+direction[0],targetY+direction[1]);
    if(!paused) flow.brush(from,world(targetX,targetY),radius,1.2);
  }
});
function orient(e: DeviceOrientationEvent) {
  if(field.inert || document.hidden || pointerId!==null || e.beta === null || e.gamma === null || !Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;
  tiltActive=true;
  motionPermission='granted';
  const angle=screen.orientation?.angle ?? window.orientation ?? 0;
  if(!origin || origin.angle!==angle) {
    origin={beta:e.beta,gamma:e.gamma,x:targetX,y:targetY,angle};
  }
  const rad=angle*Math.PI/180;
  const dx=((e.gamma-origin.gamma+540)%360-180)/30;
  const dy=((e.beta-origin.beta+540)%360-180)/30;
  const oldX=targetX, oldY=targetY;
  aim(origin.x+dx*Math.cos(rad)+dy*Math.sin(rad),origin.y+dy*Math.cos(rad)-dx*Math.sin(rad));
  if(!paused) {
    const from=world(oldX,oldY), to=world(targetX,targetY);
    const localY=flow.channel(from.x).center;
    flow.brush({x:from.x,y:localY},{x:to.x,y:localY+to.y-from.y},radius,1.4);
  }
}
function stopTilt() {
  window.removeEventListener('deviceorientation',orient);
  tiltActive=false;
  origin=null;
}
async function enableTilt() {
  if(motionPermission==='denied' || motionPermission==='pending') return;
  const sensor = window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {
    requestPermission?: () => Promise<PermissionState>;
  };
  if(motionPermission!=='granted' && typeof sensor.requestPermission==='function') {
    motionPermission='pending';
    try {
      motionPermission=await sensor.requestPermission();
    } catch {
      motionPermission='unknown';
      return;
    }
    if(motionPermission!=='granted') return;
  }
  window.addEventListener('deviceorientation',orient);
}

// Listening is enough when the browser already provides orientation readings.
// Permission requests belong to the touch gesture on browsers that gate them.
if(tiltSupported) window.addEventListener('deviceorientation',orient);
