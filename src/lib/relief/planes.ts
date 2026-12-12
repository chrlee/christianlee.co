export type Point = { x: number; y: number };
export type PlaneState = { count: number; filter: number; full: boolean; held: number; id: number };
export const filters = ['raster', 'ember', 'silver', 'static'] as const;
export type Action = 'add' | 'next' | 'expand' | 'close';
export type Pose = { x: number; y: number; width: number; height: number; angle: number };
export type Plate = Pose & {
  id: number; filter: number; shown: Pose; speed: Point; born: number;
};
type Grip = { at: Point; start: Point; corner: boolean };
const clamp = (n: number, a: number, b: number) => Math.min(b,Math.max(a,n));
const length = (p: Point) => Math.hypot(p.x,p.y);
const delta = (a: Point,b: Point) => ({ x:a.x-b.x, y:a.y-b.y });
const angle = (p: Point) => Math.atan2(p.y,p.x);
const wrap = (a: number) => Math.atan2(Math.sin(a),Math.cos(a));
function transform(p: Point, rotation: number, factor: number) {
  const c = Math.cos(rotation)*factor, s = Math.sin(rotation)*factor;
  return { x:p.x*c-p.y*s, y:p.x*s+p.y*c };
}
function middle(a: Point, b: Point) {
  return { x:(a.x+b.x)/2, y:(a.y+b.y)/2 };
}

export class Planes {
  width = 1;
  height = 1;
  readonly layers: Plate[] = [];
  private serial = 0;
  private grips = new Map<number, Grip>();
  private anchor?: Pose;
  private full = false;
  private change: (state: PlaneState) => void;
  private previous = '';
  private lastMove = 0;
  private inertia = { x:0, y:0 };
  constructor(change: (state: PlaneState) => void) { this.change = change; }

  get top() { return this.layers.at(-1); }
  get expanded() { return this.full; }
  get held() { return this.grips.size; }
  holding(token: number) { return this.grips.has(token); }
  handles() { return Array.from(this.grips.values(),g=>g.at); }
  private emit() {
    const state = { count:this.layers.length, filter:this.top?.filter ?? 0,
      full:this.full, held:this.held, id:this.top?.id ?? 0 };
    const signature = JSON.stringify(state);
    if (this.previous !== signature) { this.previous = signature; this.change(state); }
  }
  private get center() { return { x:this.width/2, y:this.height/2 }; }
  private get size() { return Math.min(this.width*.68,this.height*.61); }
  private clampPosition(p: Plate) {
    const margin = Math.min(p.width*.32,p.height*.32,60);
    p.x = clamp(p.x,margin,this.width-margin);
    p.y = clamp(p.y,margin,this.height-margin);
  }
  resize(width: number,height: number) {
    const kx = width/this.width, ky = height/this.height;
    const unit = this.size;
    this.width = width;
    this.height = height;
    for (const p of this.layers) {
      p.x *= kx; p.y *= ky;
      p.width *= this.size/unit; p.height *= this.size/unit;
      this.clampPosition(p);
      p.shown = { x:p.x,y:p.y,width:p.width,height:p.height,angle:p.angle };
    }
    this.cancel();
  }
  cancel() {
    this.grips.clear();
    this.inertia = { x:0, y:0 };
    this.anchor = undefined;
    this.emit();
  }
  pick(at: Point) {
    if (this.full) return this.top;
    for (let i=this.layers.length-1;i>=0;i--) {
      const p = this.layers[i], s = p.shown;
      const q = transform(delta(at,s),-s.angle,1);
      if (Math.abs(q.x)<s.width*.5+10 && Math.abs(q.y)<s.height*.5+10) return p;
    }
  }
  corner(p: Plate,at: Point) {
    const s = p.shown;
    const q = transform(delta(at,s),-s.angle,1);
    return !this.full && Math.abs(Math.abs(q.x)-s.width*.5)<19 && Math.abs(Math.abs(q.y)-s.height*.5)<19;
  }
  private select(p: Plate) {
    if (p !== this.top) {
      this.layers.splice(this.layers.indexOf(p),1);
      this.layers.push(p);
    }
  }
  private add(at?: Point) {
    if (this.layers.length>=3) this.layers.shift();
    const id = ++this.serial;
    const x = at?.x ?? this.width*(.5 + this.layers.length*.075);
    const y = at?.y ?? this.height*(.5 - this.layers.length*.065);
    const width = this.size;
    const pose = { x,y,width,height:width*.72,angle:0 };
    const p: Plate = { ...pose, id, filter:(id-1)%filters.length, born:0,
      shown:{ ...pose, width:0, height:0 }, speed:{x:0,y:0} };
    this.clampPosition(p);
    this.layers.push(p);
    return p;
  }
  action(name: Action, at?: Point) {
    this.cancel();
    if (name === 'close') {
      this.full = false;
      this.layers.pop();
    } else if (name === 'add') {
      this.full = false;
      this.add(at);
    } else if (name === 'expand') {
      if (!this.top) this.add();
      this.full = !this.full;
    } else if (this.top) {
      this.top.filter = (this.top.filter+1)%filters.length;
    } else this.add();
    this.emit();
  }
  scale(factor: number,turn=0) {
    const p = this.top;
    if (!p || this.full || this.held) return;
    p.width = clamp(p.width*factor,this.size*.33,this.size*2.35);
    p.height = p.width*.72;
    p.angle = wrap(p.angle+turn);
    this.clampPosition(p);
  }
  private rebase() {
    const p = this.top;
    if (!p) return;
    this.anchor = { x:p.x, y:p.y, width:p.width, height:p.height, angle:p.angle };
    for (const g of this.grips.values()) g.start = g.at;
  }
  grab(token: number, at: Point, now: number, create: boolean, allowCorner=false) {
    if (this.full || this.held>=2 || this.holding(token)) return false;
    // Joining a held plane works anywhere, even beyond its edge.
    const p = this.held ? this.top : this.pick(at) || (create ? this.add(at) : undefined);
    if (!p) return false;
    this.select(p);
    const corner = allowCorner && !this.held && this.corner(p,at);
    this.grips.set(token,{ at,start:at,corner });
    if (this.held === 2) for (const g of this.grips.values()) g.corner = false;
    this.inertia = { x:0, y:0 };
    this.lastMove = now;
    this.rebase();
    this.emit();
    return true;
  }
  move(token: number, at: Point, now: number) {
    const grip = this.grips.get(token), p = this.top, initial = this.anchor;
    if (!grip || !p || !initial) return;
    grip.at = at;
    const [a,b] = this.grips.values();
    let from = a.start, to = a.at, turn = 0, scale = 1;
    if (b || a.corner) {
      const start = delta(a.start,b?.start ?? initial);
      const end = delta(a.at,b?.at ?? initial);
      if (length(start)<24) { this.rebase(); return; }
      const w = clamp(initial.width*length(end)/length(start),this.size*.33,this.size*2.35);
      scale = w/initial.width;
      turn = wrap(angle(end)-angle(start));
      from = b ? middle(a.start,b.start) : initial;
      to = b ? middle(a.at,b.at) : initial;
    }
    // Apply the same similarity transform to the original grab point and
    // center. This prevents a jump when a second hand joins or leaves.
    const offset = transform(delta(initial,from),turn,scale);
    const x = to.x+offset.x, y = to.y+offset.y;
    const dt = Math.max(10,now-this.lastMove);
    const limit = this.size*1.3;
    this.inertia.x = b ? 0 : .35*this.inertia.x+.65*clamp(1000*(x-p.x)/dt,-limit,limit);
    this.inertia.y = b ? 0 : .35*this.inertia.y+.65*clamp(1000*(y-p.y)/dt,-limit,limit);
    p.x=x; p.y=y; p.width=initial.width*scale; p.height=initial.height*scale;
    p.angle = wrap(initial.angle+turn);
    this.clampPosition(p);
    this.lastMove = now;
  }
  release(token: number,now: number) {
    if (!this.grips.delete(token)) return;
    if (this.held || now-this.lastMove>80) this.inertia = { x:0,y:0 };
    this.rebase();
    this.emit();
  }
  advance(dt: number,reduced: boolean) {
    const top = this.top;
    if (!top) return;
    if (!this.held && !this.full && !reduced) {
      const decay = Math.exp(-dt*17);
      top.x += this.inertia.x*(1-decay)/17;
      top.y += this.inertia.y*(1-decay)/17;
      this.inertia.x *= decay; this.inertia.y *= decay;
      this.clampPosition(top);
    }
    for (const p of this.layers) {
      const s = p.shown;
      const full = p===top && this.full;
      const goal = full ? { ...this.center, width:this.width+4,height:this.height+4,angle:0 } : p;
      p.born = reduced ? 1 : Math.min(1,p.born+dt*6);
      const k = reduced ? 1 : 1-Math.exp(-dt*(this.held ? 37 : 18));
      const shift = reduced || full || !this.held ? 0 : .003;
      p.speed.x += (clamp((goal.x-s.x)*shift,-.085,.085)-p.speed.x)*k;
      p.speed.y += (clamp((goal.y-s.y)*shift,-.085,.085)-p.speed.y)*k;
      s.x += (goal.x-s.x)*k; s.y += (goal.y-s.y)*k;
      s.width += (goal.width-s.width)*k; s.height += (goal.height-s.height)*k;
      s.angle = wrap(s.angle+wrap(goal.angle-s.angle)*k);
    }
  }
}
