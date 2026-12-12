export type Point = { x: number; y: number };
export type PlaneState = { count: number; filter: number; full: boolean; held: number; id: number };
export const filters = ['ascii', 'raster', 'ember', 'silver', 'static'] as const;
export type Action = 'add' | 'nest' | 'next' | 'expand' | 'close' | 'back';
export type Pose = { x: number; y: number; width: number; height: number; angle: number };
type Slot = Point & { ratio: number; angle: number };
export type Plate = Pose & {
  id: number; filter: number; shown: Pose; speed: Point; born: number;
  parent?: Plate; slot?: Slot; cover: boolean; visible: boolean;
};
type Grip = { at: Point; start: Point; corner: boolean; dwell?: number };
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
  // Parents always precede their children. Selection can be inside a group
  // or on the group itself, independently of which layer was drawn last.
  readonly layers: Plate[] = [];
  private selected?: Plate;
  private history: Plate[] = [];
  private serial = 0;
  private grips = new Map<number, Grip>();
  private anchor?: Pose;
  private change: (state: PlaneState) => void;
  private previous = '';
  private lastMove = 0;
  private inertia = { x:0, y:0 };
  constructor(change: (state: PlaneState) => void) { this.change = change; }

  get top() { return this.selected; }
  private get zoom() { return this.history.at(-1); }
  get expanded() { return !!this.top && this.zoom===this.top; }
  get held() { return this.grips.size; }
  holding(token: number) { return this.grips.has(token); }
  handles() { return Array.from(this.grips.values(),g=>g.at); }
  private emit() {
    const state = { count:this.layers.length, filter:this.top?.filter ?? 0,
      full:this.expanded, held:this.held, id:this.top?.id ?? 0 };
    const signature = JSON.stringify(state);
    if (this.previous !== signature) { this.previous = signature; this.change(state); }
  }
  private get viewport(): Pose {
    return { x:this.width*.5,y:this.height*.5,width:this.width,height:this.height,angle:0 };
  }
  private get size() { return Math.min(this.width*.68,this.height*.61); }
  private frame(p: Plate) { return p.cover ? this.viewport : p; }

  // A slot is stored in the parent's coordinate system. Snapping a frame
  // fullscreen never overwrites the pose to which it will return.
  private place(p: Plate) {
    if (!p.parent || !p.slot) return;
    const f = this.frame(p.parent), t = p.slot;
    const c = Math.abs(Math.cos(t.angle)), s = Math.abs(Math.sin(t.angle));
    const spanX = c+.72*s, spanY = s+.72*c;
    const unit = Math.min(f.width,f.height/.72);
    p.width = Math.min(unit*t.ratio,.96*f.width/spanX,.96*f.height/spanY);
    p.height = p.width*.72;
    const mx = Math.max(0,.5*(f.width-p.width*spanX));
    const my = Math.max(0,.5*(f.height-p.width*spanY));
    const offset = transform({ x:clamp(t.x*f.width,-mx,mx), y:clamp(t.y*f.height,-my,my) },f.angle,1);
    p.x = f.x+offset.x; p.y = f.y+offset.y;
    p.angle = wrap(f.angle+t.angle);
  }
  private constrain(p: Plate) {
    if (p.parent) {
      const f = this.frame(p.parent);
      const d = transform(delta(p,f),-f.angle,1);
      p.slot = { x:d.x/f.width,y:d.y/f.height,angle:wrap(p.angle-f.angle),
        ratio:p.width/Math.min(f.width,f.height/.72) };
      this.place(p);
    } else {
      const margin = Math.min(p.width*.32,p.height*.32,60);
      p.x = clamp(p.x,margin,this.width-margin);
      p.y = clamp(p.y,margin,this.height-margin);
    }
  }
  private layout() {
    const zoom = this.zoom;
    const chain = new Set<Plate>();
    for (let a=zoom; a; a=a.parent) chain.add(a);
    for (const p of this.layers) {
      p.cover = chain.has(p);
      p.visible = !zoom || p.cover || (!!p.parent && p.parent.visible &&
        (p.parent===zoom || !p.parent.cover));
      this.place(p);
    }
  }
  resize(width: number,height: number) {
    const kx = width/this.width, ky = height/this.height;
    const unit = this.size;
    this.width = width; this.height = height;
    for (const p of this.layers) {
      if (p.parent) continue;
      p.x *= kx; p.y *= ky;
      p.width *= this.size/unit; p.height *= this.size/unit;
      this.constrain(p);
    }
    this.layout();
    for (const p of this.layers) p.shown = pose(this.frame(p));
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
      if (!p.visible || (p.cover && p!==this.zoom)) continue;
      if (p===this.zoom) return p;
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
    return !p.cover && Math.abs(Math.abs(q.x)-s.width*.5)<19 && Math.abs(Math.abs(q.y)-s.height*.5)<19;
  }

  private select(p: Plate) {
    // Stable partition by branch, raising the whole family and then the
    // touched child within it. Children stay above their parent.
    const path: Plate[] = [];
    for (let q: Plate|undefined=p; q; q=q.parent) path.push(q);
    const priority = new Map<Plate,number>();
    path.reverse().forEach((q,i)=>priority.set(q,i+1));
    for (const q of this.layers) {
      if (!priority.has(q)) priority.set(q,q.parent ? priority.get(q.parent)! : 0);
    }
    this.layers.sort((a,b)=>priority.get(a)!-priority.get(b)!);
    this.selected = p;
  }
  private add(at?: Point,parent?: Plate) {
    const id = ++this.serial;
    const f = parent ? this.frame(parent) : this.viewport;
    const offset = (id-1)*2.4;
    const radius = parent || !this.layers.length ? 0 : .18;
    const x = at?.x ?? f.x+radius*this.width*Math.cos(offset);
    const y = at?.y ?? f.y+radius*this.height*Math.sin(offset);
    const width = parent ? Math.min(f.width,f.height/.72)*.56 : this.size;
    const initial = { x,y,width,height:width*.72,angle:f.angle };
    const p: Plate = { ...initial,id,parent,filter:parent ? (parent.filter+1)%filters.length : (id-1)%filters.length,
      shown:{ ...initial,width:0,height:0 }, speed:{x:0,y:0}, born:0, cover:false, visible:true };
    this.constrain(p);
    this.layers.push(p);
    this.select(p);
    this.layout();
    return p;
  }

  snap(at: Point) {
    const target = this.pick(at,0);
    if (!target) return false;
    this.select(target);
    this.action('expand');
    return true;
  }
  action(name: Action, at?: Point) {
    this.cancel();
    const p = this.top;
    if (name==='close' && p) {
      // Remove only the chosen filter, promoting its children.
      this.history = this.history.filter(q=>q!==p);
      this.layers.splice(this.layers.indexOf(p),1);
      for (const child of this.layers) if (child.parent===p) {
        child.parent=p.parent;
        this.constrain(child);
      }
      this.selected = p.parent ?? this.layers.at(-1);
    } else if (name==='add' || name==='nest') {
      this.add(at,name==='nest' ? p : this.zoom);
    } else if (name==='back' || (name==='expand' && this.expanded)) {
      this.selected = this.history.pop() ?? p;
    } else if (name==='expand') {
      this.history.push(p ?? this.add(at));
    } else if (name==='next') {
      if (p) p.filter=(p.filter+1)%filters.length;
      else this.add();
    }
    this.layout();
    this.emit();
  }
  private limit(p: Plate,width: number) {
    if (!p.parent) return clamp(width,this.size*.33,this.size*2.35);
    const f = this.frame(p.parent), unit=Math.min(f.width,f.height/.72);
    return clamp(width,unit*.17,unit*.96);
  }
  scale(factor: number,turn=0) {
    const p = this.top;
    if (!p || p.cover || this.held) return;
    p.width = this.limit(p,p.width*factor);
    p.height = p.width*.72;
    p.angle = wrap(p.angle+turn);
    this.constrain(p);
    this.layout();
  }
  private rebase() {
    if (!this.top) return;
    this.anchor = pose(this.top);
    for (const g of this.grips.values()) g.start = g.at;
  }
  grab(token: number, at: Point, now: number, create: boolean, allowCorner=false) {
    if (this.held>=2 || this.holding(token)) return false;
    const existing = this.held ? this.top : this.pick(at,create ? 0 : 10);
    const p = existing || (create ? this.add(at) : undefined);
    if (!p) return false;
    this.select(p);
    const corner = allowCorner && !this.held && this.corner(p,at);
    const dwell = existing && !corner && (create || allowCorner) ? now : undefined;
    this.grips.set(token,{ at,start:at,corner,dwell });
    if (this.held===2) for (const g of this.grips.values()) {
      g.corner=false; g.dwell=undefined;
    }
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
    if (length(delta(at,grip.start))>clamp(this.size*.045,10,24)) grip.dwell=undefined;
    if (p.cover) return;
    const [a,b] = this.grips.values();
    let from = a.start, to = a.at, turn = 0, scale = 1;
    if (b || a.corner) {
      const start = delta(a.start,b?.start ?? initial);
      const end = delta(a.at,b?.at ?? initial);
      if (length(start)<24) { this.rebase(); return; }
      scale = this.limit(p,initial.width*length(end)/length(start))/initial.width;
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
    const grip = this.grips.get(token);
    if (!grip || !this.grips.delete(token)) return;
    if (this.held || now-this.lastMove>80) this.inertia={ x:0,y:0 };
    this.rebase();
    this.emit();
  }
  advance(dt: number,reduced: boolean,now=performance.now()) {
    const top = this.top;
    if (!top) return;
    if (this.held===1) {
      const [g] = this.grips.values();
      if (g.dwell!==undefined && now-g.dwell>680) {
        g.dwell=undefined;
        this.add(g.at,top);
        this.inertia={ x:0,y:0 };
        this.rebase();
        this.emit();
      }
    }
    if (!this.held && !top.cover && !reduced) {
      const decay = Math.exp(-dt*17);
      top.x += this.inertia.x*(1-decay)/17;
      top.y += this.inertia.y*(1-decay)/17;
      this.inertia.x *= decay; this.inertia.y *= decay;
      this.constrain(top);
    }
    const k = reduced ? 1 : 1-Math.exp(-dt*(this.held ? 37 : 18));
    for (const p of this.layers) {
      if (!p.visible) continue;
      this.place(p);
      const s=p.shown, goal=this.frame(p);
      p.born = reduced ? 1 : Math.min(1,p.born+dt*6);
      const shift = reduced || p.cover || !this.held || p!==top ? 0 : .003;
      p.speed.x += (clamp((goal.x-s.x)*shift,-.085,.085)-p.speed.x)*k;
      p.speed.y += (clamp((goal.y-s.y)*shift,-.085,.085)-p.speed.y)*k;
      s.x += (goal.x-s.x)*k; s.y += (goal.y-s.y)*k;
      s.width += (goal.width-s.width)*k; s.height += (goal.height-s.height)*k;
      s.angle = wrap(s.angle+wrap(goal.angle-s.angle)*k);
    }
  }
}
