import type { Hand } from './vision';
import type { Planes, Point } from './planes';

type Track = {
  token: number; palm: Point; last: number; target?: Point;
  grip?: 'pinch' | 'fist'; candidate?: 'pinch' | 'fist'; since: number;
  contact?: number; pressed?: number;
};
const distance = (a: Point,b: Point) => Math.hypot(a.x-b.x,a.y-b.y);
const midpoint = (a:Point,b:Point) => ({ x:(a.x+b.x)/2, y:(a.y+b.y)/2 });

// Use palm-relative distances so moving toward the lens does not change
// the gesture thresholds. Track wrists independently of detection order.
export class Gestures {
  private tracks: Track[] = [];
  private serial = 0;
  private cooldown = 0;

  expire(planes: Planes, now: number) {
    this.tracks = this.tracks.filter(t => {
      if (now-t.last < 185) return true;
      planes.release(t.token,now);
      return false;
    });
  }

  clear() {
    this.tracks = [];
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

      // A visual snap is thumb-to-middle contact followed by rapid separation.
      // No microphone. Exclude index pinches and clenched hands.
      if (!t.grip && !planes.held && inReach && now>=this.cooldown && index>.49 && folded<3) {
        if (middle<.34) {
          t.pressed ??= now;
          t.contact = now;
        } else if (middle>.64 && t.contact!==undefined && now-t.contact<215 &&
                   t.pressed!==undefined && now-t.pressed>=45) {
          planes.action('expand');
          this.cooldown=now+850;
          t.contact=t.pressed=undefined;
          t.candidate=undefined;
          continue;
        }
      }
      if (t.contact!==undefined && (now-t.contact>215 || index<.4 || folded>=3)) {
        t.contact=t.pressed=undefined;
      }
      // Closing and opening use different thresholds. The grip must survive
      // a second sample before creating anything, even if fingers cross.
      const pose = t.grip === 'fist' && folded>=2 ? 'fist'
        : t.grip === 'pinch' && index<.51 ? 'pinch'
        : folded>=3 && distance(j[8],palm)<size*.74 ? 'fist'
        : index<.315 && middle>.28 ? 'pinch' : undefined;

      if (t.grip && pose!==t.grip) {
        planes.release(t.token,now);
        t.grip=t.target=t.candidate=undefined;
      }
      if (!pose) {
        t.candidate=undefined;
        if (t.contact===undefined) brushing.push(h.hand);
        continue;
      }
      const at = pose==='pinch' ? pinch : palm;
      if (!t.grip) {
        if (!visible(at)) continue;
        if (t.candidate!==pose) { t.candidate=pose; t.since=now; continue; }
        if (now-t.since < (pose==='fist' ? 100 : 48)) continue;
        t.grip=pose;
        t.target=at;
        if (planes.expanded) {
          if (pose==='pinch' && now>this.cooldown-450) planes.action('next');
        } else planes.grab(t.token,at,now,pose==='pinch');
      } else if (planes.holding(t.token) && t.target) {
        const gap = distance(at,t.target);
        const ease = gap<Math.max(1.7,size*.019) ? 0 : Math.min(.97,.44+gap/size*2.2);
        t.target = { x:t.target.x+(at.x-t.target.x)*ease, y:t.target.y+(at.y-t.target.y)*ease };
        planes.move(t.token,t.target,now);
      } else if (pose==='fist') brushing.push(h.hand);
    }
    return brushing;
  }
}
