import type { Hand } from './vision';
import type { Planes, Point } from './planes';

type Track = {
  token: number; palm: Point; last: number; target?: Point;
  grip?: 'pinch' | 'fist'; candidate?: 'pinch' | 'fist'; since: number;
  snap?: { gap: number; reach: number; contact: number; point: Point };
  ignoreUntil?: number; start?: Point;
};
const distance = (a: Point,b: Point) => Math.hypot(a.x-b.x,a.y-b.y);
const midpoint = (a:Point,b:Point) => ({ x:(a.x+b.x)/2, y:(a.y+b.y)/2 });

// Use palm-relative distances so moving toward the lens does not change
// the gesture thresholds. Track wrists independently of detection order.
export class Gestures {
  private tracks: Track[] = [];
  private serial = 0;
  private cooldown = 0;
  private pair?: { a: Track; b: Track; gap: number };

  cancelPair() { this.pair = undefined; }

  guide(): [Point, Point] | undefined {
    const pair = this.pair;
    if (pair?.a.target && pair.b.target) return [pair.a.target,pair.b.target];
  }

  snapCue(now: number) {
    if (this.pair || now<this.cooldown) return;
    return this.tracks.find(t => t.snap && now-t.snap.contact<145)?.snap?.point;
  }

  expire(planes: Planes, now: number) {
    this.tracks = this.tracks.filter(t => {
      // Keep a possible snap through a brief loss of the fingers, but do
      // not change the release timeout for grabs.
      if (now-t.last < (t.snap ? 285 : 185)) return true;
      if (this.pair?.a===t || this.pair?.b===t) this.pair=undefined;
      planes.release(t.token,now);
      return false;
    });
  }

  clear() {
    this.tracks = [];
    this.pair = undefined;
    this.cooldown = 0;
  }

  update(planes: Planes, frames: Hand[], cropX: number, cropY: number, now: number) {
    this.expire(planes,now);
    const hands = frames.map(hand => {
      const joints = hand.map(pt => ({
        x: ((pt.x-.5)/cropX + .5)*planes.width,
        y: ((.5-pt.y)/cropY + .5)*planes.height
      }));
      const palm = midpoint(joints[0],joints[9]);
      const size = Math.max(15,distance(joints[5],joints[17]),distance(joints[0],joints[9])*.88);
      return { joints,palm,size,hand };
    });
    const matches = this.tracks.flatMap(track => hands.map(h => ({
      track, h, gap:distance(track.palm,h.palm)
    }))).sort((a,b)=>a.gap-b.gap);
    const pairs = new Map<typeof hands[number],Track>();
    const used = new Set<Track>();
    for (const {track,h,gap} of matches) {
      if (used.has(track) || pairs.has(h) || gap>Math.max(2.2*h.size,planes.width*.19)) continue;
      pairs.set(h,track);
      used.add(track);
    }
    const brushing: Hand[] = [];
    const fresh = new Set<Track>();
    for (const h of hands) {
      const { joints:j, palm, size } = h;
      let t = pairs.get(h);
      if (!t) {
        t = { token:--this.serial, palm, last:now, since:now };
        this.tracks.push(t);
      }
      t.palm=palm; t.last=now;
      const index = distance(j[4],j[8])/size;
      const middle = distance(j[4],j[12])/size;
      const folded = [8,12,16,20].filter(i=>distance(j[i],palm)<size*.7).length;
      const pinch = midpoint(j[4],j[8]);
      const visible = (p: Point) => p.x>=0 && p.x<=planes.width && p.y>=0 && p.y<=planes.height;
      const inReach = visible(pinch) || visible(palm);

      // The middle fingertip can disappear behind the thumb, then land
      // inside the palm. Test for that release BEFORE classifying a fist.
      const reach = distance(j[12],palm)/size;
      const canSnap = !t.grip && !this.pair && !planes.held && inReach && now>=this.cooldown;
      const snap = t.snap;
      if (!canSnap || (snap && now-snap.contact>275)) {
        t.snap=undefined;
      } else if (snap) {
        const opening = middle-snap.gap;
        const curl = snap.reach-reach;
        const elapsed = now-snap.contact;
        const flick = middle>.54 && opening>.29 && opening*1000>elapsed*1.85;
        const strike = reach<.69 && curl>.28 && opening>.12 && curl*1000>elapsed*1.65;
        if ((flick || strike) && folded<4 && (index>.36 || strike)) {
          if (planes.snap(snap.point)) this.cooldown=now+680;
          t.ignoreUntil=now+100;
          t.candidate=undefined;
          for (const other of this.tracks) other.snap=undefined;
          continue;
        }
        if (index<.32 || folded===4) t.snap=undefined;
      }

      // Arm on a single clear contact. At 30 fps the entire snap can
      // happen between two samples. A close index pinch takes priority.
      if (canSnap && middle<.42 && index>Math.max(.36,middle+.09) &&
          reach>.56 && distance(j[8],palm)>.73*size && (folded<3 || middle<.27)) {
        if (!t.snap || middle<t.snap.gap+.09) {
          t.snap = { gap:Math.min(middle,t.snap?.gap ?? middle), reach,
            contact:now, point:midpoint(j[4],j[12]) };
        }
      }
      if (t.snap || now<(t.ignoreUntil ?? 0)) {
        t.candidate=undefined;
        continue;
      }
      // Closing and opening use different thresholds. The grip must survive
      // a second sample before creating anything, even if fingers cross.
      const pose = t.grip === 'fist' && folded>=2 ? 'fist'
        : t.grip === 'pinch' && index<.51 ? 'pinch'
        : folded>=3 && distance(j[8],palm)<size*.74 ? 'fist'
        : index<.315 && middle>.28 ? 'pinch' : undefined;

      if (t.grip && pose!==t.grip) {
        if (this.pair?.a===t || this.pair?.b===t) this.pair=undefined;
        planes.release(t.token,now);
        t.grip=t.target=t.start=t.candidate=undefined;
      }
      if (!pose) {
        t.candidate=undefined;
        brushing.push(h.hand);
        continue;
      }
      const at = pose==='pinch' ? pinch : palm;
      if (!t.grip) {
        if (!visible(at)) continue;
        if (t.candidate!==pose) { t.candidate=pose; t.since=now; t.start=at; continue; }
        if (now-t.since < (pose==='fist' ? 100 : 48)) continue;
        t.grip=pose;
        t.target=at;
        fresh.add(t);
      } else if (t.target) {
        const gap = distance(at,t.target);
        const ease = gap<Math.max(1.7,size*.019) ? 0 : Math.min(.97,.44+gap/size*2.2);
        t.target = { x:t.target.x+(at.x-t.target.x)*ease, y:t.target.y+(at.y-t.target.y)*ease };
      }
      if (pose==='fist' && !fresh.has(t) && !planes.holding(t.token)) brushing.push(h.hand);
    }

    // Decide after both tracks have been updated. Closing two nearby pinches
    // reserves them for creation, even over an existing piece of film.
    const current = this.tracks.filter(t=>t.last===now && t.grip && t.target);
    const [a,b] = current.filter(t=>t.grip==='pinch');
    const short = Math.min(planes.width,planes.height);
    if (!this.pair && a && b && (fresh.has(a) || fresh.has(b))) {
      // A second hand joining an established drag should only resize it.
      const together = Math.abs(a.since-b.since)<450;
      const initial = together ? distance(a.start!,b.start!) : distance(a.target!,b.target!);
      if ((together || !planes.held) && initial <= short*.27) {
        planes.cancel();
        this.pair = { a,b,gap:initial };
      }
    }
    if (this.pair) {
      const { a,b,gap } = this.pair;
      if (a.last===now && b.last===now && a.target && b.target &&
          distance(a.target,b.target)>=Math.max(short*.2,gap+short*.075)) {
        const [left,right] = a.target.x<=b.target.x ? [a,b] : [b,a];
        planes.spread(left.token,right.token,left.target!,right.target!,now);
        this.pair=undefined;
      }
    } else {
      for (const t of current) {
        if (fresh.has(t)) planes.grab(t.token,t.target!,now);
        else planes.move(t.token,t.target!,now);
      }
    }
    return brushing;
  }
}
