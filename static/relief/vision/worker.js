const base = new URL('.', self.location.href).href;

async function handTracker() {
  const { HandLandmarker } = await import('./mp/vision_bundle.mjs');
  const tracker = await HandLandmarker.createFromOptions({
    wasmLoaderPath: base + 'mp/wasm/vision_wasm_internal.js',
    wasmBinaryPath: base + 'mp/wasm/vision_wasm_internal.wasm'
  }, {
    baseOptions: { modelAssetPath: base + 'hand.task', delegate: 'CPU' },
    canvas: new OffscreenCanvas(1, 1),
    runningMode: 'VIDEO',
    numHands: 2,
    minTrackingConfidence: 0.45,
    minHandDetectionConfidence: 0.48
  });

  return (frame) => {
    try {
      const result = tracker.detectForVideo(frame, performance.now());
      self.postMessage(result.landmarks);
    } finally {
      frame.close();
    }
  };
}

self.onmessage = async () => {
  try {
    const track = await handTracker();
    self.onmessage = ({ data }) => {
      try { track(data); } catch { self.postMessage('failed'); }
    };
    self.postMessage({ ready: true });
  } catch { self.postMessage('failed'); }
};
