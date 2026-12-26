import { analyzeAccessory, analyzeGarment, tryOnTop } from '../src/index.js';
import { detectPose } from './pose.js';

const get = (id) => document.getElementById(id);
const garmentSize = 700;
const portraitSize = 1200;
const accessoryTypes = new Set(['bag', 'shoes', 'headwear']);
const garmentTypes = {
  top: 'Top',
  dress: 'Dress',
  skirt: 'Skirt',
  bag: 'Bag',
  shoes: 'Shoe',
  headwear: 'Headwear',
};
const joints = {
  leftShoulder: [262, 402],
  rightShoulder: [626, 402],
  leftElbow: [243, 679],
  rightElbow: [647, 679],
  leftWrist: [191, 977],
  rightWrist: [691, 977],
  leftHip: [317, 883],
  rightHip: [571, 883],
};

let mode = 'extraction';
let extractionRevision = 0;
let kindRevision = 0;
let extraction = null;
const fitting = {
  top: null,
  portrait: null,
  pose: null,
  initialPose: null,
  poseLabel: '',
  initialLabel: '',
  editRevision: 0,
  editing: false,
  followsExtraction: true,
  extractionRevision: -1,
};
const samples = new Map();
const pending = new Set();
const versions = new Map();
const notices = { extraction: '', top: '', portrait: '', save: '' };
let frontCanvas = null;

function content(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function refreshNotice() {
  const notice = mode === 'extraction'
    ? notices.extraction
    : [notices.top, notices.portrait].filter(Boolean).join(' ');
  const text = [notice, notices.save].filter(Boolean).join(' ');
  const element = get('message');
  element.hidden = !text;
  content(element, text);
}

function setNotice(key, value) {
  notices[key] = value;
  refreshNotice();
}

function refreshReady() {
  const extractionBusy = pending.has('extraction');
  const fittingBusy = pending.has('top') || pending.has('portrait') || (extractionBusy && fitting.followsExtraction);
  get('extraction').setAttribute('aria-busy', String(extractionBusy));
  get('fitting').setAttribute('aria-busy', String(fittingBusy));
  document.body.dataset.ready = String(mode === 'extraction' ? !extractionBusy : !fittingBusy);
}

async function loadLatest(key, provision, commit, onError) {
  const version = (versions.get(key) ?? 0) + 1;
  versions.set(key, version);
  const current = () => versions.get(key) === version;
  pending.add(key);
  refreshReady();
  try {
    const result = await provision();
    if (current()) await commit(result, current);
  } catch (error) {
    if (current()) onError(error);
  } finally {
    if (current()) {
      pending.delete(key);
      refreshReady();
    }
  }
}

function cancelLoad(key) {
  versions.set(key, (versions.get(key) ?? 0) + 1);
  pending.delete(key);
  refreshReady();
}

function paint(canvas, pixels) {
  const width = pixels?.width ?? 1;
  const height = pixels?.height ?? 1;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext('2d');
  if (pixels) {
    const image = new ImageData(pixels.data, width, height);
    context.putImageData(image, 0, 0);
  } else {
    context.clearRect(0, 0, width, height);
  }
}

async function readPixels(url, maxSide) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const { naturalWidth, naturalHeight } = image;
  if (naturalWidth < 16 || naturalHeight < 16) throw new Error('Image is too small. Use at least 16 × 16 pixels.');
  const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(naturalHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function readSample(key, maxSide) {
  if (!samples.has(key)) {
    const url = import.meta.standalone
      ? import.meta.embeddedSamples[key]
      : '/examples/images/' + key + '.jpg';
    const loading = readPixels(url, maxSide).catch(() => {
      samples.delete(key);
      throw new Error('The sample image could not be loaded.');
    });
    samples.set(key, loading);
  }
  return samples.get(key);
}

async function readFile(file, maxSide) {
  const supportedType = /^image\/(?:jpeg|png|webp|avif)$/i;
  const supportedExtension = /\.(?:jpe?g|png|webp|avif)$/i;
  if (!(file.type ? supportedType.test(file.type) : supportedExtension.test(file.name))) {
    throw new Error('Choose a JPEG, PNG, WebP, or AVIF image.');
  }
  if (!file.size || file.size > 32 * 1024 ** 2) throw new Error('Choose an image up to 32 MiB.');
  const url = URL.createObjectURL(file);
  try {
    return await readPixels(url, maxSide);
  } catch {
    throw new Error('This image could not be read. Try another photo.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sampleGarment(key) {
  return async () => ({ key, name: key === 'jacket' ? 'Sample jacket' : 'Sample dress', pixels: await readSample(key, garmentSize) });
}

function userGarment(file) {
  return async () => ({ key: 'custom', name: file.name, pixels: await readFile(file, garmentSize) });
}

function describeResult(result) {
  const details = [];
  if (result.sleeves === 'long') details.push('Long sleeves');
  if (result.sleeves === 'short') details.push('Short sleeves');
  if (result.variant) details.push(result.variant[0].toUpperCase() + result.variant.slice(1));
  return [garmentTypes[result.type], ...details].join(' · ');
}

function renderPanels(result) {
  const panels = [];
  if (result) panels.push(['Front', result.front]);
  if (result?.leftArm) panels.push(['Left sleeve', result.leftArm], ['Right sleeve', result.rightArm]);
  if (result?.sleeve) panels.push(['Sleeve', result.sleeve]);

  frontCanvas = null;
  get('panels').replaceChildren(...panels.map(([label, pixels]) => {
    const container = document.createElement('div');
    container.className = 'panel';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', label + ' texture');
    paint(canvas, pixels);
    if (label === 'Front') frontCanvas = canvas;
    const name = document.createElement('span');
    name.textContent = label;
    name.setAttribute('aria-hidden', 'true');
    container.append(canvas, name);
    return container;
  }));
  content(get('panelNames'), panels.length === 1 ? '1 panel' : panels.length ? panels.length + ' panels' : 'No panels');
}

function renderColors(result) {
  const container = get('colors');
  container.hidden = !result;
  if (!result) {
    container.replaceChildren();
    return;
  }
  const colors = [
    ['Body', result.color],
    ['Sleeves', result.sleeves !== 'none' && result.sleeveColor],
    ['Hem', result.hemColor],
    ['Straps', result.strapColor],
    ['Trim', result.trimColor],
  ];
  container.replaceChildren(...colors.filter(([, color]) => color).map(([label, color]) => {
    const swatch = document.createElement('span');
    swatch.className = 'chip';
    swatch.title = label + ' ' + color.toUpperCase();
    const canvas = document.createElement('canvas');
    canvas.width = 15;
    canvas.height = 15;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', color.toUpperCase());
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0, 0, 15, 15);
    swatch.append(canvas, label);
    return swatch;
  }));
}

function analyzeCurrent() {
  if (!extraction) return;
  const type = get('kind').value;
  const { pixels, key, name } = extraction;
  const result = accessoryTypes.has(type)
    ? analyzeAccessory(pixels, type)
    : analyzeGarment(pixels, type === 'auto' ? undefined : { kind: type });
  extraction.result = result;
  extractionRevision++;

  for (const id of ['jacket', 'dress']) get(id).setAttribute('aria-pressed', String(id === key));
  const nameLabel = get('sourceName');
  content(nameLabel, name);
  nameLabel.title = name;
  content(get('sourceSize'), pixels.width + ' × ' + pixels.height);
  paint(get('source'), pixels);
  paint(get('cutout'), result?.cutout);
  content(get('category'), result ? describeResult(result) : 'No cutout');
  renderPanels(result);
  renderColors(result);
  get('saveCut').disabled = !result;
  get('saveFront').disabled = !frontCanvas;
  setNotice('extraction', result ? '' : 'Could not isolate one garment. Try another image or choose its type.');
  if (mode === 'fitting' && fitting.followsExtraction) syncFitTop();
}

function chooseExtraction(provision, resetKind = false) {
  const startedKind = kindRevision;
  setNotice('extraction', '');
  void loadLatest('extraction', provision, (input) => {
    extraction = input;
    if (resetKind && startedKind === kindRevision) get('kind').value = 'auto';
    analyzeCurrent();
  }, (error) => setNotice('extraction', error.message));
}

function setTop(garment, replacingNonTop = false) {
  fitting.top = garment;
  get('topOrigin').hidden = !replacingNonTop;
  paint(get('top'), garment.cutout);
  renderFit();
}

function chooseTop(provision, replacingNonTop = false) {
  setNotice('top', '');
  void loadLatest('top', provision, ({ pixels }) => {
    const result = analyzeGarment(pixels, { kind: 'top' });
    if (!result) throw new Error('Could not isolate a top. Use one top photographed flat against a plain background.');
    setTop(result, replacingNonTop);
  }, (error) => setNotice('top', error.message));
}

function syncFitTop() {
  fitting.extractionRevision = extractionRevision;
  if (extraction?.result?.type === 'top') {
    cancelLoad('top');
    setNotice('top', '');
    setTop(extraction.result);
  } else {
    chooseTop(sampleGarment('jacket'), Boolean(extraction));
  }
}

function modelPose(pixels) {
  return Object.fromEntries(Object.entries(joints).map(([name, [x, y]]) => [
    name,
    { x: x * pixels.width / 900, y: y * pixels.height / 1200 },
  ]));
}

function copyPose(pose) {
  return Object.fromEntries(Object.entries(pose).map(([name, point]) => [name, { ...point }]));
}

function setPose(pose, label) {
  fitting.initialPose = pose;
  fitting.initialLabel = label;
  fitting.pose = copyPose(pose);
  fitting.poseLabel = label;
  renderFit();
}

async function autoPose(pixels, current) {
  try {
    const response = await fetch('/capabilities.json', { cache: 'no-store' });
    const capabilities = response.ok ? await response.json() : null;
    if (capabilities?.pose === true && current()) {
      const canvas = document.createElement('canvas');
      paint(canvas, pixels);
      return await detectPose(canvas);
    }
  } catch {
    // Manual editing remains available when the local detector cannot start.
  }
  return null;
}

function choosePortrait(file) {
  setNotice('portrait', '');
  const provision = file ? () => readFile(file, portraitSize) : () => readSample('model', portraitSize);
  void loadLatest('portrait', provision, async (pixels, current) => {
    fitting.portrait = pixels;
    fitting.editRevision++;
    const editRevision = fitting.editRevision;
    paint(get('person'), pixels);
    setEditing(false);
    setPose(modelPose(pixels), file ? 'Manual points' : 'Sample model');
    if (!file) return;
    if (!import.meta.standalone) {
      fitting.poseLabel = 'Detecting pose…';
      content(get('poseStatus'), fitting.poseLabel);
      const pose = await autoPose(pixels, current);
      if (!current() || editRevision !== fitting.editRevision) return;
      if (pose) {
        setPose(pose, 'Pose detected in your browser');
        return;
      }
    }
    setPose(modelPose(pixels), 'Place the points on your shoulders, elbows, wrists, and hips');
    setEditing(true);
  }, (error) => setNotice('portrait', error.message));
}

function renderFit() {
  const { portrait, top, pose, poseLabel } = fitting;
  const result = portrait && top && pose ? tryOnTop(portrait, top, pose) : null;
  paint(get('output'), result ?? portrait);
  get('saveFit').disabled = !result;
  get('edit').disabled = !pose;
  const invalid = portrait && top && pose && !result;
  const status = invalid ? 'Move the points to fit the top.' : (poseLabel || 'Loading model…');
  content(get('poseStatus'), status);
  renderPoints();
}

function showMode(next) {
  if (mode === next) return;
  mode = next;
  const extractionMode = mode === 'extraction';
  get('extraction').hidden = !extractionMode;
  get('fitting').hidden = extractionMode;
  get('cutTab').setAttribute('aria-pressed', String(extractionMode));
  get('tryTab').setAttribute('aria-pressed', String(!extractionMode));
  content(get('tip'), extractionMode
    ? 'Use one garment on a plain background.'
    : 'Use a front-facing portrait that shows shoulders through hips.');
  notices.save = '';

  if (!extractionMode) {
    if (!fitting.portrait && !pending.has('portrait')) choosePortrait();
    if (fitting.extractionRevision !== extractionRevision) {
      fitting.followsExtraction = true;
      syncFitTop();
    }
  }
  refreshNotice();
  refreshReady();
}

const overlay = get('overlay');
const svg = (name) => document.createElementNS('http://www.w3.org/2000/svg', name);
const bones = svg('path');
bones.setAttribute('class', 'bones');
overlay.append(bones);
const handles = {};

for (const name of Object.keys(joints)) {
  const handle = svg('g');
  const hit = svg('circle');
  const dot = svg('circle');
  handle.setAttribute('class', 'joint');
  handle.setAttribute('tabindex', '0');
  handle.setAttribute('role', 'group');
  handle.setAttribute('aria-label', name.replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase()) + ' in image');
  handle.setAttribute('aria-describedby', 'fitHelp');
  handle.dataset.joint = name;
  hit.setAttribute('class', 'hit');
  dot.setAttribute('class', 'dot');
  handle.append(hit, dot);
  overlay.append(handle);
  handles[name] = { handle, hit, dot };
}

function renderPoints() {
  const { pose, portrait, editing } = fitting;
  if (!pose || !editing) return;
  const { width, height } = portrait;
  overlay.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  const rect = overlay.getBoundingClientRect();
  const scale = Math.min(rect.width / width, rect.height / height);
  if (!scale) return;
  for (const [name, { handle, hit, dot }] of Object.entries(handles)) {
    const { x, y } = pose[name];
    handle.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
    hit.setAttribute('r', 22 / scale);
    dot.setAttribute('r', 5.5 / scale);
  }
  const line = (...names) => 'M' + names.map((name) => pose[name].x + ' ' + pose[name].y).join('L');
  bones.setAttribute('d', [
    line('leftWrist', 'leftElbow', 'leftShoulder', 'rightShoulder', 'rightElbow', 'rightWrist'),
    line('leftShoulder', 'leftHip', 'rightHip', 'rightShoulder'),
  ].join(' '));
}

function setEditing(editing) {
  fitting.editing = editing;
  overlay.toggleAttribute('hidden', !editing);
  get('resetFit').hidden = !editing;
  get('fitHelp').hidden = !editing;
  get('edit').setAttribute('aria-pressed', String(editing));
  content(get('edit'), editing ? 'Done adjusting' : 'Adjust fit');
  renderPoints();
}

let drag = null;
let fitFrame = 0;

function pointerPosition(event) {
  const matrix = overlay.getScreenCTM();
  if (!matrix) return null;
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
}

function moveJoint(name, x, y) {
  const { pose, portrait } = fitting;
  pose[name] = {
    x: Math.max(0, Math.min(portrait.width - 1, x)),
    y: Math.max(0, Math.min(portrait.height - 1, y)),
  };
  fitting.editRevision++;
  fitting.poseLabel = 'Adjusted points';
  renderPoints();
  if (!fitFrame) {
    fitFrame = requestAnimationFrame(() => {
      fitFrame = 0;
      renderFit();
    });
  }
}

overlay.addEventListener('pointerdown', (event) => {
  const handle = event.target.closest('[data-joint]');
  if (!handle || drag || event.button !== 0) return;
  const start = pointerPosition(event);
  if (!start) return;
  event.preventDefault();
  const point = fitting.pose[handle.dataset.joint];
  drag = { pointer: event.pointerId, handle, dx: point.x - start.x, dy: point.y - start.y };
  handle.setAttribute('data-dragging', '');
  handle.focus({ preventScroll: true });
  overlay.setPointerCapture(event.pointerId);
});

overlay.addEventListener('pointermove', (event) => {
  if (drag?.pointer !== event.pointerId) return;
  const point = pointerPosition(event);
  if (point) moveJoint(drag.handle.dataset.joint, point.x + drag.dx, point.y + drag.dy);
});

function finishDrag(event) {
  if (drag?.pointer !== event.pointerId) return;
  drag.handle.removeAttribute('data-dragging');
  drag = null;
}

overlay.addEventListener('pointerup', finishDrag);
overlay.addEventListener('pointercancel', finishDrag);
overlay.addEventListener('lostpointercapture', finishDrag);

overlay.addEventListener('keydown', (event) => {
  const name = event.target.dataset.joint;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = directions[event.key];
  if (!name || !direction) return;
  event.preventDefault();
  const point = fitting.pose[name];
  const step = Math.max(fitting.portrait.width, fitting.portrait.height) / 600 * (event.shiftKey ? 5 : 1);
  moveJoint(name, point.x + direction[0] * step, point.y + direction[1] * step);
});

new ResizeObserver(renderPoints).observe(get('frame'));

function savePng(canvas, name) {
  canvas.toBlob((blob) => {
    if (!blob) {
      setNotice('save', 'The PNG could not be saved.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
}

const on = (id, handler) => get(id).addEventListener('click', handler);
let garmentTarget = 'extraction';

function pickFile(id) {
  const input = get(id);
  input.value = '';
  input.click();
}

function pickTop() {
  garmentTarget = 'top';
  pickFile('garmentFile');
}

on('cutTab', () => showMode('extraction'));
on('tryTab', () => showMode('fitting'));
on('jacket', () => chooseExtraction(sampleGarment('jacket'), true));
on('dress', () => chooseExtraction(sampleGarment('dress'), true));
on('pick', () => {
  garmentTarget = 'extraction';
  pickFile('garmentFile');
});
on('pickTop', pickTop);
on('pickTopMobile', pickTop);
on('resetTop', () => {
  fitting.followsExtraction = false;
  chooseTop(sampleGarment('jacket'));
});
on('pickPerson', () => pickFile('personFile'));
on('pickPersonMobile', () => pickFile('personFile'));
on('resetPerson', () => choosePortrait());
on('edit', () => setEditing(!fitting.editing));
on('resetFit', () => {
  fitting.editRevision++;
  setPose(fitting.initialPose, fitting.initialLabel);
});
on('saveCut', () => savePng(get('cutout'), 'garment-cutout.png'));
on('saveFront', () => savePng(frontCanvas, 'garment-front.png'));
on('saveFit', () => savePng(get('output'), 'garment-fit.png'));

get('kind').addEventListener('change', () => {
  kindRevision++;
  analyzeCurrent();
});
get('garmentFile').addEventListener('change', (event) => {
  const [file] = event.target.files;
  if (!file) return;
  const loader = userGarment(file);
  if (garmentTarget === 'top') {
    fitting.followsExtraction = false;
    chooseTop(loader);
  } else {
    chooseExtraction(loader);
  }
  event.target.value = '';
});
get('personFile').addEventListener('change', (event) => {
  const [file] = event.target.files;
  if (!file) return;
  choosePortrait(file);
  event.target.value = '';
});

chooseExtraction(sampleGarment('jacket'));
