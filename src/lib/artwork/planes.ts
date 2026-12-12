export type Point = { x: number; y: number };
export type PlaneState = { count: number; depth: number; filter: number; held: number };
export const filters = ['ascii', 'raster', 'ember', 'silver', 'static'] as const;
export type Action = 'add' | 'next' | 'expand' | 'close' | 'back';
export type Pose = { x: number; y: number; width: number; height: number; angle: number };
export type Plate = Pose & {
  filter: number; shown: Pose; speed: Point; born: number;
  // A frame remembers the arrangement inside its full-screen view. These
  // positions are independent of the frame's own position and dimensions.
  view: Plate[];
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
function pose(p: Pose): Pose {
  return { x:p.x, y:p.y, width:p.width, height:p.height, angle:p.angle };
}

export class Planes {
  width = 1;
  height = 1;
  private root: Plate[] = [];
  private history: Plate[] = [];
  private serial = 0;
  private grips = new Map<number, Grip>();
  private anchor?: Pose;
  private change: (state: PlaneState) => void;
  private previous = '';
  private lastMove = 0;
  private inertia = { x:0, y:0 };
  constructor(change: (state: PlaneState) => void) { this.change = change; }

  get base() { return this.history.at(-1); }
  get layers() { return this.base?.view ?? this.root; }
  get top() { return this.layers.at(-1) ?? this.base; }
  get held() { return this.grips.size; }
  holding(token: number) { return this.grips.has(token); }
  handles() { return Array.from(this.grips.values(),g=>g.at); }
  private emit() {
    const state = { count:this.layers.length, depth:this.history.length,
      filter:this.top?.filter ?? 0, held:this.held };
    const signature = JSON.stringify(state);
    if (this.previous !== signature) { this.previous = signature; this.change(state); }
  }
  private get viewport(): Pose {
    return { x:this.width*.5,y:this.height*.5,width:this.width,height:this.height,angle:0 };
  }
  private get size() { return Math.min(this.width*.68,this.height*.61); }

  private constrain(p: Plate) {
    const margin = Math.min(p.width*.32,p.height*.32,60);
    p.x = clamp(p.x,margin,this.width-margin);
    p.y = clamp(p.y,margin,this.height-margin);
  }
  resize(width: number,height: number) {
    const kx = width/this.width, ky = height/this.height;
    const unit = this.size;
    this.width = width; this.height = height;
    const pending = [...this.root];
    while (pending.length) {
      const p = pending.pop()!;
      p.x *= kx; p.y *= ky;
      p.width *= this.size/unit; p.height *= this.size/unit;
      this.constrain(p);
      p.shown = pose(p);
      for (const other of p.view) pending.push(other);
    }
    if (this.base) this.base.shown = this.viewport;
    this.cancel();
  }
  cancel() {
    this.grips.clear();
    this.inertia = { x:0, y:0 };
    this.anchor = undefined;
    this.emit();
  }
  pick(at: Point, padding=10) {
    for (let i=this.layers.length-1;i>=0;i--) {
      const p = this.layers[i], s = p.shown;
      const v = delta(at,s);
      // Invert the shader's perspective tilt for an exact hit at the ring.
      const divisor = 1-(v.x*p.speed.x+v.y*p.speed.y)/Math.max(1,s.width,s.height);
      if (divisor<=0) continue;
      const q = transform(v,-s.angle,1/divisor);
      if (Math.abs(q.x)<=s.width*.5+padding && Math.abs(q.y)<=s.height*.5+padding) return p;
    }
  }
  corner(p: Plate,at: Point) {
    const s = p.shown;
    const q = transform(delta(at,s),-s.angle,1);
    return Math.abs(Math.abs(q.x)-s.width*.5)<19 && Math.abs(Math.abs(q.y)-s.height*.5)<19;
  }

  private add(at?: Point, span?: Point) {
    const id = this.serial++;
    const f = this.viewport, radius = this.layers.length ? .18 : 0;
    const x = at?.x ?? f.x+radius*this.width*Math.cos(id*2.4);
    const y = at?.y ?? f.y+radius*this.height*Math.sin(id*2.4);
    const width = span ? this.limit(length(span)) : this.size;
    const initial = { x,y,width,height:width*.72,angle:span ? angle(span) : 0 };
    const filter = ((this.top?.filter ?? -1)+1)%filters.length;
    const p: Plate = { ...initial, filter, view:[], speed:{x:0,y:0}, born:0,
      shown:span ? pose(initial) : { ...initial,width:0,height:0 } };
    this.constrain(p);
    this.layers.push(p);
  }
  snap(at: Point) {
    const target = this.pick(at,0);
    if (!target && !this.base) return false;
    this.cancel();
    if (target) this.history.push(target);
    else this.back();
    this.emit();
    return true;
  }
  private back() {
    this.history.pop();
    if (this.base) this.base.shown = this.viewport;
  }
  action(name: Action, at?: Point) {
    this.cancel();
    const p = this.top;
    if (name==='close') this.layers.pop();
    else if (name==='add') this.add(at);
    else if (name==='back') this.back();
    else if (name==='expand') {
      const target = this.layers.at(-1);
      if (target) this.history.push(target);
    } else if (name==='next' && p) p.filter=(p.filter+1)%filters.length;
    this.emit();
  }
  private limit(width: number) {
    return clamp(width,this.size*.28,this.size*2.35);
  }
  scale(factor: number,turn=0) {
    const p = this.layers.at(-1);
    if (!p || this.held) return;
    p.width = this.limit(p.width*factor);
    p.height = p.width*.72;
    p.angle = wrap(p.angle+turn);
    this.constrain(p);
  }
  private rebase() {
    if (!this.top) return;
    this.anchor = pose(this.top);
    for (const g of this.grips.values()) g.start = g.at;
  }
  // Keep the opening gesture continuous with resizing and rotation.
  spread(a: number, b: number, left: Point, right: Point, now: number) {
    this.cancel();
    this.add(middle(left,right),delta(right,left));
    this.grips.set(a,{ at:left,start:left,corner:false });
    this.grips.set(b,{ at:right,start:right,corner:false });
    this.lastMove = now;
    this.rebase();
    this.emit();
  }
  grab(token: number, at: Point, now: number, allowCorner=false) {
    if (this.held>=2 || this.holding(token)) return false;
    const p = this.pick(at);
    if (!p || (this.held && p!==this.top)) return false;
    if (p!==this.top) {
      this.layers.splice(this.layers.indexOf(p),1);
      this.layers.push(p);
    }
    const corner = allowCorner && !this.held && this.corner(p,at);
    this.grips.set(token,{ at,start:at,corner });
    if (this.held===2) for (const g of this.grips.values()) g.corner=false;
    this.inertia={ x:0,y:0 };
    this.lastMove=now;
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
      scale = this.limit(initial.width*length(end)/length(start))/initial.width;
      turn = wrap(angle(end)-angle(start));
      from = b ? middle(a.start,b.start) : initial;
      to = b ? middle(a.at,b.at) : initial;
    }
    const offset = transform(delta(initial,from),turn,scale);
    const x = to.x+offset.x, y = to.y+offset.y;
    const dt = Math.max(10,now-this.lastMove), limit = this.size*1.3;
    this.inertia.x = b ? 0 : .35*this.inertia.x+.65*clamp(1000*(x-p.x)/dt,-limit,limit);
    this.inertia.y = b ? 0 : .35*this.inertia.y+.65*clamp(1000*(y-p.y)/dt,-limit,limit);
    p.x=x; p.y=y; p.width=initial.width*scale; p.height=initial.height*scale;
    p.angle = wrap(initial.angle+turn);
    this.constrain(p);
    this.lastMove = now;
  }
  release(token: number,now: number) {
    if (!this.grips.delete(token)) return;
    if (this.held || now-this.lastMove>80) this.inertia={ x:0,y:0 };
    this.rebase();
    this.emit();
  }
  advance(dt: number,reduced: boolean) {
    const top = this.top;
    if (!top) return;
    const base = this.base;
    if (!this.held && top!==base && !reduced) {
      const decay = Math.exp(-dt*17);
      top.x += this.inertia.x*(1-decay)/17;
      top.y += this.inertia.y*(1-decay)/17;
      this.inertia.x *= decay; this.inertia.y *= decay;
      this.constrain(top);
    }
    const k = reduced ? 1 : 1-Math.exp(-dt*(this.held ? 37 : 18));
    if (base) this.animate(base,this.viewport,k,reduced,false);
    for (const p of this.layers) {
      p.born = reduced ? 1 : Math.min(1,p.born+dt*6);
      this.animate(p,p,k,reduced,p===top && !!this.held);
    }
  }
  private animate(p: Plate,goal: Pose,k: number,reduced: boolean,dragging: boolean) {
    const s=p.shown;
    const shift = !reduced && dragging ? .003 : 0;
    p.speed.x += (clamp((goal.x-s.x)*shift,-.085,.085)-p.speed.x)*k;
    p.speed.y += (clamp((goal.y-s.y)*shift,-.085,.085)-p.speed.y)*k;
    s.x += (goal.x-s.x)*k; s.y += (goal.y-s.y)*k;
    s.width += (goal.width-s.width)*k; s.height += (goal.height-s.height)*k;
    s.angle = wrap(s.angle+wrap(goal.angle-s.angle)*k);
  }
}
