// Loose grains share a carrier current. Each grain keeps its own velocity,
// inertia and transverse position when a gesture disturbs it.
export type Point = { x: number; y: number };

export class ParticleCurrent {
  currentSpeed!: number;
  viscousDrag!: number;
  spread!: number;
  settling!: number;
  diffusion!: number;
  drySlip!: number;
  impulse!: number;
  time;
  randomState;
  count;
  vertices;
  profile;
  x;
  y;
  vx;
  vy;
  lane;
  size;
  seed;
  inertia;

  constructor(count = 14000) {
    this.count = count;
    this.time = 0;
    this.randomState = 350073;
    this.setMedium([1,0,0,0,0]);
    this.x = new Float32Array(count);
    this.y = new Float32Array(count);
    this.vx = new Float32Array(count);
    this.vy = new Float32Array(count);
    this.lane = new Float32Array(count);
    this.size = new Float32Array(count);
    this.seed = new Float32Array(count);
    this.inertia = new Float32Array(count);
    this.vertices = new Float32Array(count*4);
    this.profile = Array.from({length:801}, (_, i) => this.channel(i/600-.16));
    for (let i=0; i<count; i++) this.emit(i, -.12+1.24*this.random());
  }

  random() {
    this.randomState = (Math.imul(1664525,this.randomState)+1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  channel(x: number) {
    const turn = Math.tanh((x-.52)*5.2);
    const bank = Math.exp(-((x-.77)**2)/.023);
    const pocket = Math.exp(-((x-.39)**2)/.011);
    return {center:.60-.18*x-.094*turn-.058*bank,
      slope:-.18-.489*(1-turn*turn)+.116*(x-.77)*bank/.023,
      width:.032+.133*bank+.089*pocket,
      spread:-.266*(x-.77)*bank/.023-.178*(x-.39)*pocket/.011};
  }

  emit(i: number, x: number, direction = 1) {
    const shape = this.channel(x);
    const lane = Math.sqrt(-2*Math.log(Math.max(.0001,this.random()))) * Math.cos(6.283185*this.random());
    const s = this.random();
    this.lane[i] = lane;
    this.seed[i] = this.random();
    this.size[i] = .75 + 3.4*s*s + 2.1*s**8;
    this.inertia[i] = .65 + .82*s;
    this.x[i] = x;
    this.y[i] = shape.center + lane*shape.width;
    this.vx[i] = direction * .029 / this.inertia[i];
    this.vy[i] = this.vx[i]*(shape.slope+shape.spread*lane);
  }

  setMedium(weights: number[]) {
    const [paint, film, stone, graphite, ink] = weights;
    this.currentSpeed = paint + 1.08*film + .59*stone + .87*graphite + 1.14*ink;
    this.viscousDrag = 1.35*paint + 1.65*film + 2.5*stone + 2.25*graphite + .84*ink;
    this.spread = 2.2*paint + 2.4*film + 1.04*stone + .82*graphite + 3.7*ink;
    this.settling = .018*stone;
    this.diffusion = .031*ink;
    this.drySlip = graphite;
    this.impulse = paint + 1.22*film + .65*stone + 1.1*graphite + 1.2*ink;
  }

  step(dt: number, gravityX = 0, gravityY = 0) {
    this.time += dt;
    for (let i=0; i<this.count; i++) {
      const x=this.x[i], y=this.y[i], lane=this.lane[i];
      const p=this.profile[Math.max(0, Math.min(800, Math.round((x+.16)*600)))];
      const off = y-p.center;
      const swirl = Math.sin(13*x+6*off-this.time*.27);
      const phase = Math.cos(9*x-9*off+this.time*.19);
      const vx = this.currentSpeed*(.031+.007*phase+.007*swirl) / this.inertia[i];
      const vy = vx*(p.slope+p.spread*lane)+.024*swirl*phase;
      const drag = this.viscousDrag / this.inertia[i];
      this.vx[i] += dt*(drag*(vx-this.vx[i]) + gravityX);
      this.vy[i] += dt*(drag*(vy-this.vy[i])+.43*(lane*p.width-off)+this.settling*this.size[i]/3+this.diffusion*(2*this.seed[i]-1)*swirl + gravityY);
      this.x[i] += this.vx[i]*dt;
      this.y[i] += this.vy[i]*dt;
      if (this.x[i]>1.13) this.emit(i, -.12-.026*this.random());
      else if (this.x[i]<-.155) this.emit(i, 1.10+.026*this.random(), -1);
    }
  }

  // Sweep an elliptical brush through world coordinates. Momentum follows
  // the stroke, with a radial impulse that separates neighboring grains.
  brush(from: Point, to: Point, radius: Point, strength: number, tap = false) {
    const dx=to.x-from.x, dy=to.y-from.y;
    const sx=dx/radius.x, sy=dy/radius.y;
    const length2=sx*sx+sy*sy;
    if (!tap && length2<.000001) return;
    const amount=tap ? .9 : Math.min(1,Math.sqrt(length2));
    for (let i=0;i<this.count;i++) {
      const px=(this.x[i]-from.x)/radius.x, py=(this.y[i]-from.y)/radius.y;
      const t=length2 ? Math.max(0, Math.min(1,(px*sx+py*sy)/length2)) : 0;
      const rx=px-t*sx, ry=py-t*sy, d2=rx*rx+ry*ry;
      if (d2>=1) continue;
      const gain=this.impulse*strength*amount*(1-d2)**2/this.inertia[i];
      const along=1/Math.max(1,Math.sqrt(length2));
      const pushX=gain*radius.x*(sx*along+rx*this.spread);
      const pushY=gain*radius.y*(sy*along+ry*this.spread)*(1-.27*this.drySlip);
      // Immediate contact displacement, followed by momentum in the current.
      // Limiting each component keeps a fast swipe local to the brush.
      this.x[i]+=Math.max(-.034, Math.min(.034, .18*pushX));
      this.y[i]+=Math.max(-.045, Math.min(.045, .18*pushY));
      this.vx[i]=Math.max(-.48,Math.min(.48,this.vx[i]+pushX));
      this.vy[i]=Math.max(-.48,Math.min(.48,this.vy[i]+pushY));
    }
  }

  updateVertices() {
    for (let i=0;i<this.count;i++) {
      const k=i*4;
      this.vertices[k]=this.x[i]; this.vertices[k+1]=this.y[i];
      this.vertices[k+2]=this.size[i]; this.vertices[k+3]=this.seed[i];
    }
  }
}
