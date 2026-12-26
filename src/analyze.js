import { inspectGarment, fitGarment } from './garment.js';
import { fitAccessory } from './accessory.js';
import { fitHeadwear } from './headwear.js';
import { inspectShoe } from './shoe-profile.js';

const FOREGROUND = 3;

// Copy only selected pixels. Transparent padding should contain neither the
// original background color nor references to a larger source buffer.
function crop({ image, mask, left, right, top, bottom }) {
  const width = right - left + 1;
  const height = bottom - top + 1;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = (top + y) * image.width + left;
    for (let x = 0; x < width; x++) {
      if (mask[row + x] !== FOREGROUND) continue;
      const src = (row + x) * 4;
      const dst = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) data[dst + c] = image.data[src + c];
    }
  }
  return {
    bounds: { x: left, y: top, width, height },
    cutout: { width, height, data },
  };
}

function armPanel(pair, side) {
  const width = pair.width / 2;
  const height = pair.height;
  const stride = width * 4;
  const data = new Uint8ClampedArray(stride * height);
  for (let y = 0; y < height; y++) {
    const offset = (2 * y + side) * stride;
    data.set(pair.data.subarray(offset, offset + stride), y * stride);
  }
  return { width, height, data };
}

function usable(panel) {
  return panel?.width > 0 && panel.height > 0;
}

/** Analyze one flat-lay garment, optionally overriding its silhouette class. */
export function analyzeGarment(image, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return null;
  const analysis = inspectGarment(image);
  if (!analysis) return null;
  const fit = fitGarment(analysis, options.kind);
  if (!usable(fit?.front)) return null;
  const { kind, front, color, sleeveColor, hemColor, strapColor, shape } = fit;
  const sleeve = usable(fit.sleeve) ? fit.sleeve : null;
  const paired = sleeve && (shape.profile === 'hooded' || shape.profile === 'sweater');
  return {
    type: kind, ...crop(analysis), front, color, sleeveColor, hemColor, strapColor, shape,
    hooded: shape.profile === 'hooded',
    sleeves: fit.longSleeves ? 'long' : fit.hasSleeves ? 'short' : 'none',
    sleeveLayout: paired ? 'paired' : sleeve ? 'single' : 'none',
    sleeve: paired ? null : sleeve,
    leftArm: paired ? armPanel(sleeve, 0) : null,
    rightArm: paired ? armPanel(sleeve, 1) : null,
  };
}

/** Analyze a front-facing bag or head accessory, or the side view of one shoe. */
export function analyzeAccessory(image, type) {
  if (!['bag', 'shoes', 'headwear'].includes(type)) return null;
  const analysis = type === 'shoes' ? inspectShoe(image) : inspectGarment(image, { detectTops: false });
  if (!analysis) return null;
  const fit = type === 'headwear' ? fitHeadwear(analysis) : fitAccessory(analysis, type);
  if (!usable(fit?.front)) return null;
  return { type, ...crop(analysis), ...fit };
}
