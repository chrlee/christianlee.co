export type Landmark = { x: number; y: number };
export type Hand = Landmark[];

type Receiver = {
  hands: (points: Hand[]) => void;
  failed: () => void;
};

// Only request a new camera frame when the worker has finished the previous
// sample. The letter simulation and video continue at the display rate.
export function startVision(video: HTMLVideoElement, receiver: Receiver) {
  let active = true;
  let worker: Worker | undefined;
  let timer = 0;
  let timeout = 0;
  let lastFrame = -1;
  let initialized = false;

  function stop() {
    active = false;
    clearTimeout(timer);
    clearTimeout(timeout);
    worker?.terminate();
  }

  function fail() {
    if (!active) return;
    stop();
    receiver.failed();
  }

  async function capture() {
    if (!active || !worker) return;
    if (video.readyState < 2 || document.hidden || video.currentTime === lastFrame) {
      timer = window.setTimeout(capture, 20);
      return;
    }
    lastFrame = video.currentTime;
    timeout = window.setTimeout(fail, initialized ? 15000 : 45000);
    try {
      const frame = await createImageBitmap(video);
      if (!active) { frame.close(); return; }
      worker.postMessage(frame,[frame]);
    } catch { fail(); }
  }

  try {
    worker = new Worker('/artwork/vision/worker.js?v=3', { name: 'hands' });
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (!active) return;
      clearTimeout(timeout);
      if (data === 'failed') return fail();
      if (data.ready) return void capture();
      initialized = true;
      receiver.hands(data);
      timer = window.setTimeout(capture,8);
    };
    timeout = window.setTimeout(fail,90000);
    worker.postMessage('start');
  } catch { fail(); }
  return stop;
}
