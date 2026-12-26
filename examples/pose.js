const MIN_VISIBILITY = 0.5;
const MAX_DETECTION_SIDE = 1280;

// MediaPipe indices are anatomical. Each arm must stay attached to its own shoulder.
const ANATOMICAL_LEFT = { Shoulder: 11, Elbow: 13, Wrist: 15, Hip: 23 };
const ANATOMICAL_RIGHT = { Shoulder: 12, Elbow: 14, Wrist: 16, Hip: 24 };

let landmarkerPromise;

async function createLandmarker() {
  const assets = new URL('/.pose/', import.meta.url);
  const bundle = new URL('vision_bundle.mjs', assets);
  const { FilesetResolver, PoseLandmarker } = await import(bundle.href);
  const wasm = await FilesetResolver.forVisionTasks(new URL('wasm', assets).href);
  return PoseLandmarker.createFromOptions(wasm, {
    baseOptions: {
      modelAssetPath: new URL('pose_landmarker_lite.task', assets).href,
      delegate: 'CPU',
    },
    canvas: document.createElement('canvas'),
    runningMode: 'IMAGE',
    numPoses: 1,
  });
}

/** Detect one visible upper body and return its landmarks in canvas pixels. */
export async function detectPose(canvas) {
  const { width, height } = canvas;
  if (!width || !height) return null;

  landmarkerPromise ??= createLandmarker().catch((cause) => {
    landmarkerPromise = undefined;
    throw new Error('Could not load local pose detection. Run node examples/setup-pose.mjs and reload.', { cause });
  });
  const landmarker = await landmarkerPromise;

  let input = canvas;
  const scale = MAX_DETECTION_SIDE / Math.max(width, height);
  if (scale < 1) {
    input = document.createElement('canvas');
    input.width = Math.max(1, Math.round(width * scale));
    input.height = Math.max(1, Math.round(height * scale));
    input.getContext('2d').drawImage(canvas, 0, 0, input.width, input.height);
  }

  const [landmarks] = landmarker.detect(input).landmarks;
  if (!landmarks) return null;

  const leftShoulder = landmarks[ANATOMICAL_LEFT.Shoulder];
  const rightShoulder = landmarks[ANATOMICAL_RIGHT.Shoulder];
  if (!leftShoulder || !rightShoulder) return null;

  const [leftIndices, rightIndices] = leftShoulder.x < rightShoulder.x
    ? [ANATOMICAL_LEFT, ANATOMICAL_RIGHT]
    : [ANATOMICAL_RIGHT, ANATOMICAL_LEFT];
  const pose = {};
  for (const [side, indices] of [['left', leftIndices], ['right', rightIndices]]) {
    for (const [joint, index] of Object.entries(indices)) {
      const point = landmarks[index];
      const visible = point?.visibility >= MIN_VISIBILITY;
      const insideImage = point && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
      if (!visible || !insideImage) return null;
      pose[side + joint] = { x: point.x * width, y: point.y * height };
    }
  }
  return pose;
}
