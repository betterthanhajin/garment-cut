import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';

const version = '0.10.21';
const packageRoot = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${version}/`;
const modelUrl = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const directory = new URL('../.pose/', import.meta.url);

// Runtime digests are from the published npm tarball. The model digest matches
// the Pose Landmarker Lite model linked in the official MediaPipe guide.
const runtimeFiles = {
  'vision_bundle.mjs': '40f4123dfcd75cfa58add046919cc6f52fde66f009ff582997c09ba54c6ba27c',
  'wasm/vision_wasm_internal.js': '4a97e2520ba506c680ecd6ba6acfb146888afa0e2746d57f205352bc6ebb82eb',
  'wasm/vision_wasm_internal.wasm': 'f00ec4731faa23b3e714d00e88d4d10e2df5c0a427d3a2b4ae6e3526fdd14ef7',
  'wasm/vision_wasm_nosimd_internal.js': '927def7b465c51b86e4b3060f93646aca4e27121f4b8fc0483786e407ea9cf1f',
  'wasm/vision_wasm_nosimd_internal.wasm': '3821ea9b1f7fb8c549ef2a064ef5c85750bf375c545a49fd6eea0df44a95f1f4',
};

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function installAsset(path, source, digest) {
  const destination = new URL(path, directory);
  try {
    const existing = await readFile(destination);
    if (sha256(existing) === digest) {
      console.log(`Verified .pose/${path}`);
      return;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  console.log(`Downloading .pose/${path}`);
  const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}) for ${source}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== digest) throw new Error(`SHA-256 mismatch for ${source}`);

  const temporary = new URL(`${path}.${randomUUID()}.tmp`, directory);
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}

try {
  await mkdir(new URL('wasm/', directory), { recursive: true });
  for (const [path, digest] of Object.entries(runtimeFiles)) {
    await installAsset(path, new URL(path, packageRoot), digest);
  }
  await installAsset('pose_landmarker_lite.task', modelUrl, '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a');
  console.log('Pose assets are ready.');
} catch (error) {
  console.error(`Pose setup failed. ${error.message}`);
  process.exitCode = 1;
}
