import type { Hand } from './vision';

type Point = { x: number; y: number };
type Palm = { joints: Point[]; center: Point; size: number };

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Coordinates and velocities are CSS pixels and pixels per second. The grid
// stays fixed as the camera changes. Each glyph has its own mass and spring.
export class Letters {
  readonly columns: number;
  readonly rows: number;
  readonly cells: Float32Array;
  readonly motion: Float32Array;
  private velocity: Float32Array;
  private palms: Palm[] = [];
  private previousTime = 0;
  private unit: number;
  private active = false;

  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    const density = Math.max(Math.sqrt(width * height / 34000), width < 650 ? 6.3 : 7.85);
    this.columns = Math.max(2, Math.round(width * 1.19 / density));
    this.rows = Math.max(2, Math.round(height / (1.19 * density)));
    this.unit = Math.max(48, Math.min(123, Math.min(width, height)*.135));
    const n = this.columns * this.rows;
    this.cells = new Float32Array(n * 3);
    this.motion = new Float32Array(n * 3);
    this.velocity = new Float32Array(n * 2);
    let seed = 1;
    for (let i=0; i<n; i++) {
      this.cells[3*i] = (i % this.columns + .5) / this.columns;
      this.cells[3*i+1] = (Math.floor(i / this.columns) + .5) / this.rows;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      this.cells[3*i+2] = seed / 4294967296;
    }
  }

  // Integrate the entire path between consecutive samples so fast movements
  // still leave a continuous wake on slower hand trackers.
  sweep(from: Point, to: Point, radius = this.unit, strength = 1) {
    const dx = to.x - from.x, dy = to.y - from.y;
    const length = Math.hypot(dx,dy);
    const burst = length < .01;
    const amount = strength * (burst ? .56*radius : Math.min(length, radius*1.35));
    const { width, height, columns, rows, cells, velocity, motion } = this;
    const left = Math.max(0, Math.floor((Math.min(from.x,to.x)-radius)*columns/width));
    const right = Math.min(columns, Math.ceil((Math.max(from.x,to.x)+radius)*columns/width));
    const bottom = Math.max(0, Math.floor((Math.min(from.y,to.y)-radius)*rows/height));
    const top = Math.min(rows, Math.ceil((Math.max(from.y,to.y)+radius)*rows/height));
    const inverse = burst ? 0 : 1/length;
    const limit = 17*this.unit;

    for (let row=bottom; row<top; row++) {
      for (let col=left; col<right; col++) {
        const i = row*columns+col, k = 3*i, j = 2*i;
        const x = cells[k]*width-from.x + .32*motion[k];
        const y = cells[k+1]*height-from.y + .32*motion[k+1];
        const t = Math.min(1, Math.max(0, (x*dx+y*dy)*inverse*inverse));
        const a = x-dx*t, b = y-dy*t;
        const d2 = a*a+b*b;
        if (d2 >= radius*radius) continue;
        const d = Math.sqrt(d2);
        const seed = cells[k+2];
        const falloff = 1 - d2/(radius*radius);
        const impact = amount * falloff*falloff * (.032 + 1.34*seed*seed);
        // Separate either side of the stroke and entrain a fraction of its motion.
        const twist = (seed-.5)*1.57;
        const radial = 1/Math.max(1,d);
        const fx = impact*((a-b*twist)*radial + dx*inverse*.58);
        const fy = impact*((b+a*twist)*radial + dy*inverse*.58);
        velocity[j] = Math.min(limit, Math.max(-limit,velocity[j]+fx*16));
        velocity[j+1] = Math.min(limit, Math.max(-limit,velocity[j+1]+fy*16));
        motion[k] += fx*.17;
        motion[k+1] += fy*.17;
        motion[k+2] = Math.min(1,motion[k+2]+impact*2.8/radius);
      }
    }
    this.active = true;
  }

  hands(frames: Hand[], cropX: number, cropY: number, now: number) {
    const next = frames.map(hand => {
      const joints = hand.map(pt => ({
        x: ((pt.x-.5)/cropX + .5)*this.width,
        y: ((.5-pt.y)/cropY + .5)*this.height
      }));
      const center = { x: (joints[0].x + joints[9].x)*.5, y: (joints[0].y+joints[9].y)*.5 };
      const size = Math.max(this.unit*.65, Math.min(this.unit*2.8,
        Math.max(distance(joints[5],joints[17]), distance(joints[0],joints[9])*.83)));
      return { joints, center, size };
    });

    // MediaPipe can reorder the two hands. Pair by nearest palm, never draw
    // a stroke across the frame when a hand is lost and reacquired.
    const previous = now-this.previousTime < 270 ? this.palms : [];
    const pairs: { old: Palm; current: Palm; gap: number }[] = [];
    for (const old of previous) for (const current of next) {
      const gap = distance(old.center,current.center);
      if (gap < Math.max(2.1*this.unit, current.size*1.8)) pairs.push({ old, current, gap });
    }
    pairs.sort((a,b) => a.gap-b.gap);
    const used = new Set<Palm>();
    const matched = new Set<Palm>();
    for (const { old, current } of pairs) {
      if (used.has(old) || matched.has(current)) continue;
      used.add(old);
      matched.add(current);
      const span = current.size;
      const deadZone = Math.max(1.6,span*.023);
      const move = (from: Point, to: Point, radius: number, strength: number) => {
        const gap = distance(from,to);
        if (gap < deadZone) {
          to.x = from.x; to.y = from.y;
          return;
        }
        const ease = Math.min(.95, .36 + gap/span*3.);
        to.x = from.x + (to.x-from.x)*ease;
        to.y = from.y + (to.y-from.y)*ease;
        this.sweep(from,to,radius,strength*Math.min(1,(gap-deadZone)/(.075*span)));
      };
      move(old.center,current.center,span*.57,.73);
      for (const tip of [4,8,12,16,20]) {
        move(old.joints[tip],current.joints[tip],span*.245+.095*this.unit,.82);
        move(old.joints[tip-2],current.joints[tip-2],span*.23,.38);
      }
    }
    for (const palm of next) if (!matched.has(palm)) {
      this.sweep(palm.center,palm.center,palm.size*.8,.66);
    }
    this.previousTime = now;
    this.palms = next;
  }

  update(seconds: number) {
    if (!this.active) return false;
    const { motion, velocity, cells } = this;
    const dt = Math.min(seconds,.045);
    const friction = Math.exp(-10.8*dt);
    const cooling = Math.exp(-3.95*dt);
    this.active = false;
    for (let k=0,j=0;k<motion.length;k+=3,j+=2) {
      if (motion[k+2] === 0) continue;
      const stiffness = 72+cells[k+2]*46;
      const vx = velocity[j] = (velocity[j]-stiffness*motion[k]*dt)*friction;
      const vy = velocity[j+1] = (velocity[j+1]-stiffness*motion[k+1]*dt)*friction;
      motion[k] += vx*dt;
      motion[k+1] += vy*dt;
      motion[k+2] *= cooling;
      if (motion[k+2] < .005 && Math.abs(vx)+Math.abs(vy) < 1 &&
          Math.abs(motion[k])+Math.abs(motion[k+1]) < .18) {
        motion[k] = motion[k+1] = motion[k+2] = velocity[j] = velocity[j+1] = 0;
      } else this.active = true;
    }
    return true;
  }
}
