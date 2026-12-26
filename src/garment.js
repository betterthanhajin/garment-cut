import { longTop, topPattern } from './top-panels.js';

const KINDS = new Set(['top', 'dress', 'skirt']);
const FITTED_WAIST = 0.4;
const MAX_SOURCE_SIDE = 1200;
const MAX_TEXTURE_SIDE = 480;
const MAX_SLEEVE_SIDE = 144;
const VISIBLE_ALPHA = 128;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function quantile(values, portion) {
  values.sort((a, b) => a - b);
  return values[Math.round((values.length - 1) * portion)];
}

function medianColor(samples) {
  return [0, 1, 2].map(channel => quantile(samples.map(pixel => pixel[channel]), 0.5));
}

function distance(r, g, b, reference) {
  return (r - reference[0]) ** 2 + (g - reference[1]) ** 2 + (b - reference[2]) ** 2;
}

function pixelContrast(data, from, to) {
  const a = from * 4;
  const b = to * 4;
  const red = data[a] - data[b];
  const green = data[a + 1] - data[b + 1];
  const blue = data[a + 2] - data[b + 2];
  return red * red + green * green + blue * blue;
}

function fitBackdrop(samples) {
  // A quadratic surface follows both directional light and broad falloff.
  // The three channels share the same least-squares system.
  const matrix = Array.from({ length: 6 }, () => new Float64Array(9));
  for (const { color, basis } of samples) {
    for (let row = 0; row < 6; row += 1) {
      for (let col = 0; col < 6; col += 1) matrix[row][col] += basis[row] * basis[col];
      for (let channel = 0; channel < 3; channel += 1) matrix[row][6 + channel] += basis[row] * color[channel];
    }
  }

  // A small penalty keeps the model stable when most of one side is obstructed.
  for (let i = 0; i < 6; i += 1) matrix[i][i] += 0.005;
  for (let pivot = 0; pivot < 6; pivot += 1) {
    const scale = matrix[pivot][pivot];
    for (let col = pivot; col < 9; col += 1) matrix[pivot][col] /= scale;
    for (let row = 0; row < 6; row += 1) {
      if (row === pivot) continue;
      const weight = matrix[row][pivot];
      for (let col = pivot; col < 9; col += 1) matrix[row][col] -= weight * matrix[pivot][col];
    }
  }
  return [0, 1, 2].map(channel => matrix.map(row => row[6 + channel]));
}

function backgroundModel({ data, width, height }) {
  const step = Math.max(1, Math.floor((width + height) / 180));
  const edges = [];
  function add(x, y) {
    const offset = (y * width + x) * 4;
    const u = 2 * x / (width - 1) - 1;
    const v = 2 * y / (height - 1) - 1;
    edges.push({ color: [data[offset], data[offset + 1], data[offset + 2]],
      alpha: data[offset + 3], basis: [1, u, v, u * v, u * u, v * v], x, y });
  }
  for (let x = 0; x < width; x += step) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 0; y < height; y += step) {
    add(0, y);
    add(width - 1, y);
  }
  if (edges.filter(pixel => pixel.alpha < VISIBLE_ALPHA).length > edges.length * 0.14) {
    return { transparent: true };
  }

  const colors = edges.filter(pixel => pixel.alpha >= VISIBLE_ALPHA);
  const base = medianColor(colors.map(pixel => pixel.color));
  if (quantile(colors.map(pixel => distance(...pixel.color, base)), 0.8) <= 5 ** 2) {
    function backdrop(_x, _y, output) {
      for (let channel = 0; channel < 3; channel += 1) output[channel] = base[channel];
    }
    return { flat: base, backdrop, cutoff: 11 ** 2, edgeCutoff: 15 ** 2 };
  }
  const likely = colors.filter(({ color }) => {
    const red = color[0] - base[0];
    const green = color[1] - base[1];
    const blue = color[2] - base[2];
    return Math.max(red, green, blue) - Math.min(red, green, blue) <= 25
      && distance(...color, base) < 110 ** 2;
  });
  if (likely.length < colors.length * 0.48) return null;
  let samples = likely;
  const reference = [0, 0, 0];
  let coefficients;
  const xScale = 2 / (width - 1);
  const yScale = 2 / (height - 1);
  function backdrop(x, y, output) {
    const u = x * xScale - 1;
    const v = y * yScale - 1;
    for (let channel = 0; channel < 3; channel += 1) {
      const curve = coefficients[channel];
      output[channel] = clamp(curve[0] + u * (curve[1] + v * curve[3] + u * curve[4])
        + v * (curve[2] + v * curve[5]), 0, 255);
    }
  }

  function residual(pixel) {
    backdrop(pixel.x, pixel.y, reference);
    return Math.sqrt(distance(...pixel.color, reference));
  }
  // Discard atypical edge samples before refitting so decor and a
  // frame-touching garment do not dictate the backdrop's color.
  for (let pass = 0; pass < 3; pass += 1) {
    coefficients = fitBackdrop(samples);
    const errors = likely.map(residual);
    const tolerance = clamp(quantile([...errors], 0.6) * 1.85 + 5, 13, 62);
    const inliers = likely.filter((_, i) => errors[i] <= tolerance);
    if (inliers.length < likely.length * 0.6) break;
    samples = inliers;
  }
  const noise = quantile(likely.map(residual), 0.6);
  if (noise > 43) return null;
  return { backdrop, cutoff: clamp(noise * 1.65 + 6, 11, 27) ** 2,
    edgeCutoff: clamp(noise * 0.85 + 12, 15, 28) ** 2 };
}

function couldBeBackdropShade(r, g, b, reference) {
  const red = reference[0] - r;
  const green = reference[1] - g;
  const blue = reference[2] - b;
  const darkest = Math.max(red, green, blue);
  const lightest = Math.min(red, green, blue);
  return lightest >= -32 && darkest <= 103
    && darkest - lightest <= Math.min(55, 20 + Math.max(0, darkest) * 0.6);
}

function bridgePrint(mask, width, height) {
  const limit = clamp(Math.round(Math.min(width, height) * 0.011), 1, 8);
  function bridge(lines, startStride, pixelStride, length) {
    for (let line = 0; line < lines; line += 1) {
      let previous = -limit - 2;
      const start = line * startStride;
      for (let position = 0; position < length; position += 1) {
        if (mask[start + position * pixelStride] !== 0) continue;
        if (position - previous <= limit + 1) {
          for (let gap = previous + 1; gap < position; gap += 1) mask[start + gap * pixelStride] = 0;
        }
        previous = position;
      }
    }
  }
  // Pale stitches and stripes can match the backdrop but still sit between fabric pixels.
  bridge(width, 1, width, height);
  bridge(height, width, 1, width);
}

function trimEdgeProps(image, region, queue, total, flood) {
  const { data, width, height } = image;
  const { mask, left, right, top, bottom } = region;
  const marginX = width * 0.027;
  const marginY = height * 0.027;
  if (left > marginX && right < width - 1 - marginX && top > marginY && bottom < height - 1 - marginY) return;

  const span = right - left + 1;
  const length = bottom - top + 1;
  const samples = [];
  const step = Math.max(2, Math.round(Math.min(width, height) / 70));
  for (let y = Math.round(top + length * 0.23); y < bottom - length * 0.20; y += step) {
    for (let x = Math.round(left + span * 0.23); x < right - span * 0.23; x += step) {
      const index = y * width + x;
      if (mask[index] !== 3) continue;
      const pos = index * 4;
      samples.push([data[pos], data[pos + 1], data[pos + 2]]);
    }
  }
  if (samples.length < 10) return;
  const [r, g, b] = medianColor(samples);
  const sum = Math.max(1, r + g + b);
  const redGreen = (r - g) / sum;
  const blueGreen = (b - g) / sum;
  // Only trim by color when there is compelling evidence of one main fabric.
  if (Math.max(Math.abs(redGreen), Math.abs(blueGreen)) < 0.20) return;
  function matches(index) {
    const pos = index * 4;
    const red = data[pos];
    const green = data[pos + 1];
    const blue = data[pos + 2];
    const total = Math.max(1, red + green + blue);
    return Math.abs((red - green) / total - redGreen) + Math.abs((blue - green) / total - blueGreen) < 0.24;
  }

  // Mark off-color pixels and inspect connected pockets while reusing
  // the main component's queue. Labels 5 and 6 are temporary.
  let fabricCount = 0;
  let fabricLeft = right;
  let fabricRight = left;
  for (let i = 0; i < total; i += 1) {
    const index = queue[i];
    if (matches(index)) {
      fabricCount += 1;
      const x = index % width;
      fabricLeft = Math.min(fabricLeft, x);
      fabricRight = Math.max(fabricRight, x);
    } else {
      mask[index] = 5;
    }
  }
  if (fabricCount <= total * 0.48 || fabricCount >= total * 0.985) {
    for (let i = 0; i < total; i += 1) mask[queue[i]] = 3;
    return false;
  }

  const fabricCenter = (fabricLeft + fabricRight) / 2;
  const centralWidth = (fabricRight - fabricLeft) * 0.22;
  let trimmed = false;
  const positionLimits = [left + span * 0.24, right - span * 0.24, top + length * 0.24, bottom - length * 0.24];
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const index = y * width + x;
      if (mask[index] !== 5) continue;
      const count = flood(index, 5, 6);
      let remove = false;
      if (count > total * 0.009) {
        const edge = [false, false, false, false];
        const nearby = [0, 0, 0, 0];
        let componentLeft = right;
        let componentRight = left;
        let mirrored = 0;
        for (let i = 0; i < count; i += 1) {
          const x = queue[i] % width;
          const y = Math.floor(queue[i] / width);
          componentLeft = Math.min(componentLeft, x);
          componentRight = Math.max(componentRight, x);
          const otherX = fabricLeft + fabricRight - x;
          if (otherX >= 0 && otherX < width) {
            const other = y * width + otherX;
            if (mask[other] >= 3 && pixelContrast(data, queue[i], other) <= 43 ** 2) mirrored += 1;
          }
          if (x <= marginX) edge[0] = true;
          if (x >= width - 1 - marginX) edge[1] = true;
          if (y <= marginY) edge[2] = true;
          if (y >= height - 1 - marginY) edge[3] = true;
          if (x < positionLimits[0]) nearby[0] += 1;
          if (x > positionLimits[1]) nearby[1] += 1;
          if (y < positionLimits[2]) nearby[2] += 1;
          if (y > positionLimits[3]) nearby[3] += 1;
        }
        // Full-width bands and matching fabric on opposite sides can touch
        // the frame when a garment is tightly cropped.
        const crossesBody = componentLeft < fabricCenter - centralWidth
          && componentRight > fabricCenter + centralWidth;
        remove = edge.some((touches, side) => touches && nearby[side] > count * 0.67
          && (side < 2 ? mirrored < count * 0.59 : !crossesBody));
      }
      for (let i = 0; i < count; i += 1) mask[queue[i]] = remove ? 1 : 3;
      trimmed ||= remove;
    }
  }
  return trimmed;
}

function garmentMask(image, model, keepShades = false) {
  const { data, width, height } = image;
  const size = width * height;
  // Unresolved = 0, backdrop = 1, visited = 2, selected garment = 3, shade candidate = 4.
  const mask = new Uint8Array(size);
  const queue = new Int32Array(size);
  const reference = model.flat ?? [0, 0, 0];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const pixel = index * 4;
      if (data[pixel + 3] < VISIBLE_ALPHA) {
        mask[index] = 1;
      } else if (!model.transparent) {
        if (!model.flat) model.backdrop(x, y, reference);
        const r = data[pixel];
        const g = data[pixel + 1];
        const b = data[pixel + 2];
        if (distance(r, g, b, reference) <= model.cutoff) {
          mask[index] = 1;
        } else if (!keepShades && couldBeBackdropShade(r, g, b, reference)) {
          mask[index] = 4;
        }
      }
    }
  }

  let count = 0;
  function enqueue(index, from, to) {
    if (mask[index] !== from) return;
    mask[index] = to;
    queue[count++] = index;
  }
  function flood(from, to) {
    for (let cursor = 0; cursor < count; cursor += 1) {
      const index = queue[cursor];
      const x = index % width;
      if (x > 0) enqueue(index - 1, from, to);
      if (x < width - 1) enqueue(index + 1, from, to);
      if (index >= width) enqueue(index - width, from, to);
      if (index < size - width) enqueue(index + width, from, to);
    }
  }

  if (!model.transparent) {
    for (let x = 0; x < width; x += 1) {
      enqueue(x, 1, 2);
      enqueue(size - width + x, 1, 2);
    }
    for (let y = 0; y < height; y += 1) {
      enqueue(y * width, 1, 2);
      enqueue(y * width + width - 1, 1, 2);
    }
    function visit(index, next, canLookBehind, canLookAhead) {
      if (mask[next] !== 4) {
        enqueue(next, 1, 2);
        return;
      }
      const step = next - index;
      const before = canLookBehind ? index - step : index;
      const after = canLookAhead ? next + step : next;
      // Check across the transition as well as at adjacent pixels. A
      // resampled cloth edge can blend over several pixels like a shadow.
      if (pixelContrast(data, index, next) > model.edgeCutoff || pixelContrast(data, before, after) > model.edgeCutoff * 2.85) return;
      if (model.flat) {
        const column = next % width;
        const contour = model.edgeCutoff * 2;
        if (column >= 2 && column < width - 2 && pixelContrast(data, next - 2, next + 2) > contour) return;
        if (next >= width * 2 && next < size - width * 2 && pixelContrast(data, next - width * 2, next + width * 2) > contour) return;
      }
      enqueue(next, 4, 2);
    }
    for (let cursor = 0; cursor < count; cursor += 1) {
      const index = queue[cursor];
      const x = index % width;
      if (x > 0) visit(index, index - 1, x < width - 1, x > 1);
      if (x < width - 1) visit(index, index + 1, x > 0, x < width - 2);
      if (index >= width) visit(index, index - width, index < size - width, index >= width * 2);
      if (index < size - width) visit(index, index + width, index >= width, index < size - width * 2);
    }
    if (count < size * 0.055) return null;
    // Similar-colored pixels enclosed by fabric may be part of its print.
    for (let i = 0; i < size; i += 1) mask[i] = mask[i] === 2 ? 1 : 0;
    bridgePrint(mask, width, height);
  }

  function pickLargest(from, visited) {
    let largest = -1;
    let largestCount = 0;
    for (let index = 0; index < size; index += 1) {
      if (mask[index] !== from) continue;
      count = 0;
      enqueue(index, from, visited);
      flood(from, visited);
      if (count > largestCount) {
        largest = index;
        largestCount = count;
      }
    }
    if (largestCount < Math.max(24, size * 0.024)) return false;
    count = 0;
    enqueue(largest, visited, 3);
    flood(visited, 3);
    return true;
  }

  if (!pickLargest(0, 2)) return null;
  function bounds(pixels, length) {
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let i = 0; i < length; i += 1) {
      const index = pixels[i];
      const x = index % width;
      const y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return { mask, left, right, top, bottom };
  }

  let region = bounds(queue, count);
  if (!model.transparent && trimEdgeProps(image, region, queue, count, (index, from, to) => {
    count = 0;
    enqueue(index, from, to);
    flood(from, to);
    return count;
  })) {
    if (!pickLargest(3, 0)) return null;
    region = bounds(queue, count);
  }
  if (region.right - region.left < 10 || region.bottom - region.top < 10) return null;
  return region;
}

function rowProfiles({ width }, { mask, left, right, top, bottom }) {
  const middle = (left + right) / 2;
  const rows = [];
  for (let y = top; y <= bottom; y += 1) {
    const offset = y * width;
    let rowLeft = right;
    let rowRight = left;
    let bodyLeft = right;
    let bodyRight = left;
    let bestSpan = -Infinity;
    for (let x = left; x <= right; x += 1) {
      if (mask[offset + x] !== 3) continue;
      const start = x;
      while (x < right && mask[offset + x + 1] === 3) x += 1;
      rowLeft = Math.min(rowLeft, start);
      rowRight = x;
      const distanceFromCenter = Math.max(0, start - middle, middle - x);
      const score = x - start - distanceFromCenter * 3;
      if (score > bestSpan) {
        bestSpan = score;
        bodyLeft = start;
        bodyRight = x;
      }
    }
    rows.push({ rowLeft, rowRight, bodyLeft, bodyRight, width: bodyRight - bodyLeft + 1 });
  }
  return rows;
}

function between(rows, start, end) {
  return rows.slice(Math.floor(start * (rows.length - 1)), Math.floor(end * (rows.length - 1)) + 1);
}

function measureShape(image, region, detectTops = true) {
  const rows = rowProfiles(image, region);
  const height = rows.length;
  const width = region.right - region.left + 1;
  const topBand = between(rows, 0.12, 0.29);
  const upperWidth = quantile(topBand.map(row => row.rowRight - row.rowLeft + 1), 0.7);
  const hemWidth = quantile(between(rows, 0.7, 0.98).map(row => row.width), 0.78);
  const earlyWidth = quantile(between(rows, 0.11, 0.22).map(row => row.width), 0.65);
  const middleWidth = quantile(between(rows, 0.34, 0.51).map(row => row.width), 0.5);
  const baseWidth = quantile(between(rows, 0.61, 0.91).map(row => row.width), 0.5);
  const center = quantile(between(rows, 0.58, 0.89).map(row => (row.bodyLeft + row.bodyRight) / 2), 0.5);
  const shoulder = between(rows, 0.015, 0.12);
  const neckline = shoulder.some(row => row.rowRight - row.rowLeft + 1 > row.width * 1.42
    && row.rowLeft < center - width * 0.11 && row.rowRight > center + width * 0.11);

  const radius = Math.max(2, Math.round(height * 0.018));
  const widths = rows.map((_, index) => {
    const start = Math.max(0, index - radius);
    const end = Math.min(height - 1, index + radius);
    let widthSum = 0;
    for (let i = start; i <= end; i += 1) widthSum += rows[i].width;
    return widthSum / (end - start + 1);
  });
  let waistIndex = Math.round((height - 1) * 0.42);
  const score = index => widths[index] + Math.abs(index / (height - 1) - 0.42) * width * 0.12;
  for (let index = Math.ceil(height * 0.28); index <= Math.floor(height * 0.58); index += 1) {
    if (score(index) < score(waistIndex)) waistIndex = index;
  }
  const waistWidth = widths[waistIndex];
  const sleeveThreshold = waistWidth * 1.33;
  const topSleeve = upperWidth > sleeveThreshold;
  const aspect = height / Math.max(upperWidth, waistWidth);
  const flare = hemWidth / waistWidth;
  let kind = 'top';
  if (height < width * 1.14 && earlyWidth < middleWidth * 0.93 && middleWidth < hemWidth * 0.91) {
    kind = 'skirt';
  } else if ((flare > 1.29 && aspect > 1.18 && (neckline || topSleeve || aspect > 1.55))
    || (flare > 1.5 && upperWidth > waistWidth * 1.4) || (neckline && aspect > 2.05)) {
    kind = 'dress';
  } else if (!neckline && !topSleeve && upperWidth < hemWidth * 0.91 && flare > 1.11) {
    kind = 'skirt';
  }

  const dressBodiceWidth = Math.max(waistWidth, Math.min(upperWidth, waistWidth * 1.27));
  const panels = detectTops ? longTop(rows) : null;
  if (panels) kind = 'top';
  return { rows, widths, center, kind, waistIndex, baseWidth, dressBodiceWidth, hemWidth, panels };
}

// On a pale knit the background flood can run through the whole body,
// leaving separate dark patches. Only keep the second mask if it
// reunites those patches into a top with two identifiable sleeves.
function recoverPanels(image, background, region) {
  if (background.transparent) return null;
  const { mask } = region;
  let main = 0, fragments = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] === 3) main += 1;
    else if (mask[i] === 2) fragments += 1;
  }
  if (fragments < main * .09) return null;
  const whole = garmentMask(image, background, true);
  if (!whole) return null;
  const shape = measureShape(image, whole);
  if (!shape.panels) return null;
  let kept = 0, recovered = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (whole.mask[i] !== 3) continue;
    if (mask[i] === 3) kept += 1;
    else if (mask[i] === 2) recovered += 1;
  }
  return kept > main * .9 && recovered > fragments * .55 ? { ...whole, ...shape } : null;
}

/** Analyze one tightly framed garment on a plain or transparent background. */
export function inspectGarment(image, { detectTops = true } = {}) {
  const { width, height, data } = image ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 12 || height < 12
    || width > MAX_SOURCE_SIDE || height > MAX_SOURCE_SIDE
    || !(data instanceof Uint8ClampedArray) || data.length !== width * height * 4) return null;
  const background = backgroundModel(image);
  if (!background) return null;
  const region = garmentMask(image, background);
  if (!region) return null;
  const shape = measureShape(image, region, detectTops);
  if (detectTops && !shape.panels) {
    const knit = recoverPanels(image, background, region);
    if (knit) return { image, background, ...knit };
  }
  return { image, background, ...region, ...shape };
}

function estimateSleeves(analysis, kind, bodyWidth) {
  if (kind === 'skirt') return { hasSleeves: false, longSleeves: false };
  const { rows } = analysis;
  const threshold = bodyWidth * 1.24;
  const sleeveRows = between(rows, 0.08, kind === 'dress' ? 0.4 : 0.86);
  const hasSleeves = between(sleeveRows, 0, 0.53).some(row => row.rowRight - row.rowLeft + 1 > threshold);
  const longSleeves = hasSleeves && between(sleeveRows, 0.65, 0.91).some(row =>
    row.rowRight - row.rowLeft + 1 > threshold && row.width < (row.rowRight - row.rowLeft + 1) * 0.83);
  return { hasSleeves, longSleeves };
}

function sampleColor(analysis, start, end, range, fallback, rejectShadow = false) {
  const { image: { data, width }, mask, rows, top } = analysis;
  const step = Math.max(1, Math.floor(rows.length / 110));
  const bins = new Map();
  const reference = [0, 0, 0];
  let dominant;
  for (let row = Math.round(start * (rows.length - 1)); row <= Math.round(end * (rows.length - 1)); row += step) {
    const [left, right] = range(rows[row], row);
    for (let x = Math.max(analysis.left, Math.ceil(left)); x <= Math.min(analysis.right, Math.floor(right)); x += step) {
      const index = (top + row) * width + x;
      if (mask[index] !== 3) continue;
      const offset = index * 4;
      const r = data[offset];
      const g = data[offset + 1];
      const b = data[offset + 2];
      if (rejectShadow && !analysis.background.transparent) {
        analysis.background.backdrop(x, top + row, reference);
        if (distance(r, g, b, reference) < 78 ** 2) continue;
      }
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      let bin = bins.get(key);
      if (!bin) {
        bin = { count: 0, r: 0, g: 0, b: 0 };
        bins.set(key, bin);
      }
      bin.count += 1;
      bin.r += r;
      bin.g += g;
      bin.b += b;
      if (!dominant || bin.count > dominant.count) dominant = bin;
    }
  }
  if (!dominant) return fallback;
  return '#' + [dominant.r, dominant.g, dominant.b]
    .map(value => Math.round(value / dominant.count).toString(16).padStart(2, '0')).join('');
}

function paintRows(analysis, width, height, bounds) {
  const { image, mask, rows, top } = analysis;
  const data = new Uint8ClampedArray(width * height * 4);
  const nearest = new Int32Array(image.width);
  for (let y = 0; y < height; y += 1) {
    const { rowIndex, left, right } = bounds(y / Math.max(1, height - 1));
    const offset = (top + rowIndex) * image.width;
    // Extend fabric pixels across gaps between the silhouette and its rectangular texture.
    let previous = -image.width;
    for (let x = left; x <= right; x += 1) {
      if (mask[offset + x] === 3) previous = x;
      nearest[x] = previous;
    }
    let next = 2 * image.width;
    for (let x = right; x >= left; x -= 1) {
      if (mask[offset + x] === 3) next = x;
      if (next - x < x - nearest[x]) nearest[x] = next;
    }
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.round(left + x / Math.max(1, width - 1) * (right - left));
      const found = nearest[sourceX];
      const source = (offset + (found >= left && found <= right ? found : rows[rowIndex].bodyLeft)) * 4;
      const target = (y * width + x) * 4;
      data[target] = image.data[source];
      data[target + 1] = image.data[source + 1];
      data[target + 2] = image.data[source + 2];
      data[target + 3] = 255;
    }
  }
  return { data, width, height };
}

function torsoCenter(analysis, kind, center, bodyWidth) {
  if (kind !== 'top') return () => center;
  const { rows, left, right } = analysis;
  const estimate = (start, end) => {
    const centers = between(rows, start, end)
      .filter(row => row.width >= bodyWidth * 0.7 && row.width <= bodyWidth * 1.23)
      .map(row => (row.bodyLeft + row.bodyRight) / 2);
    return centers.length ? quantile(centers, 0.5) : center;
  };
  const upper = estimate(0.46, 0.60);
  const lower = estimate(0.74, 0.88);
  const height = rows.length - 1;
  const drift = clamp((lower - upper) / 0.28, -height * 0.38, height * 0.38);
  return row => clamp(upper + (row / height - 0.53) * drift, left, right);
}

function paintTexture(analysis, kind, center, bodyWidth, centerAt) {
  const { rows, widths, waistIndex } = analysis;
  // Keep most necklines, but don't stretch a handful of strap pixels over the chest.
  const upperCoverage = kind === 'top' ? 0.27 : 0.74;
  const fullUpperRow = between(rows, 0, 0.25).findIndex(row => row.width >= bodyWidth * upperCoverage
    && (kind !== 'dress' || (row.bodyLeft < center && row.bodyRight > center)));
  const first = Math.max(0, fullUpperRow);
  const hemThreshold = Math.max(bodyWidth, analysis.hemWidth) * (kind === 'top' ? 0.24 : 0.56);
  const last = Math.max(Math.round((rows.length - 1) * 0.74), rows.findLastIndex(row => row.width >= hemThreshold));
  const fitHeight = last - first + 1;
  const fitWidth = Math.max(bodyWidth, analysis.hemWidth);
  const scale = Math.min(1, MAX_TEXTURE_SIDE / Math.max(fitHeight, fitWidth));

  return paintRows(analysis, Math.round(fitWidth * scale), Math.round(fitHeight * scale), v => {
    const sourceRow = kind !== 'dress' ? first + v * (last - first) : v < FITTED_WAIST
      ? first + v / FITTED_WAIST * (waistIndex - first)
      : waistIndex + (v - FITTED_WAIST) / (1 - FITTED_WAIST) * (last - waistIndex);
    const rowIndex = Math.round(sourceRow);
    const row = rows[rowIndex];
    let span = bodyWidth;
    let middle = centerAt(rowIndex);
    if (kind === 'skirt' || (kind === 'dress' && v >= FITTED_WAIST)) {
      span = Math.max(row.width, widths[rowIndex]);
      middle = (row.bodyLeft + row.bodyRight) / 2;
    } else if (kind === 'top' && v > 0.65) {
      span = Math.max(bodyWidth, widths[rowIndex]);
    } else if (kind === 'dress' && v > 0.28) {
      const mix = (v - 0.28) / (FITTED_WAIST - 0.28);
      span += (widths[waistIndex] - span) * mix;
    }
    return { rowIndex,
      left: Math.max(analysis.left, Math.round(middle - (span - 1) / 2)),
      right: Math.min(analysis.right, Math.round(middle + (span - 1) / 2)) };
  });
}

function paintSleeve(analysis, kind, centerAt, bodyWidth, longSleeves) {
  const { rows, waistIndex } = analysis;
  const span = Math.round(bodyWidth * 0.49);
  const maxRow = Math.floor((rows.length - 1) * (longSleeves ? 0.89 : 0.5));
  const stop = kind === 'dress' ? Math.min(maxRow, waistIndex - 2) : maxRow;
  const left = [];
  const right = [];
  for (let index = Math.floor(rows.length * 0.06); index <= stop; index += 1) {
    const row = rows[index];
    const center = centerAt(index);
    const innerLeft = Math.floor(center - span);
    const innerRight = Math.ceil(center + span);
    if (innerLeft - row.rowLeft > bodyWidth * 0.065) {
      left.push({ rowIndex: index, left: row.rowLeft, right: innerLeft });
    }
    if (row.rowRight - innerRight > bodyWidth * 0.065) {
      right.push({ rowIndex: index, left: innerRight, right: row.rowRight });
    }
  }
  const sleeveRows = left.length >= right.length ? left : right;
  if (sleeveRows.length < 8) return null;
  const width = quantile(sleeveRows.map(row => row.right - row.left + 1), 0.8);
  const scale = Math.min(1, MAX_SLEEVE_SIDE / Math.max(width, sleeveRows.length));
  return paintRows(analysis, Math.round(width * scale), Math.round(sleeveRows.length * scale),
    v => sleeveRows[Math.round(v * (sleeveRows.length - 1))]);
}

// Both arms travel in one small JPEG, split down its centre. Their cuffs,
// trim and graphics need not be the same on the left and right.
function sleevePair(analysis, left, right) {
  const paths = [left, right];
  const height = Math.min(MAX_SLEEVE_SIDE, left.length, right.length);
  const width = clamp(Math.round(height * .36), 8, Math.floor(MAX_SLEEVE_SIDE / 2));
  const data = new Uint8ClampedArray(2 * width * height * 4);
  const stride = width * 4;
  for (const [i, path] of paths.entries()) {
    const arm = paintRows(analysis, width, height, v => path[Math.round(v * (path.length - 1))]);
    for (let y = 0; y < height; y += 1) {
      data.set(arm.data.subarray(y * stride, (y + 1) * stride), (2 * y + i) * stride);
    }
  }
  return { data, width: width * 2, height };
}

function fitLongTop(analysis) {
  const { start, hem, center, bodyWidth, hooded } = analysis.panels;
  const { front: bounds, height, left, right } = topPattern(analysis);
  if (Math.min(left.length, right.length) < 8) return null;
  const scale = Math.min(1, MAX_TEXTURE_SIDE / Math.max(height, bodyWidth));
  const front = paintRows(analysis, Math.round(bodyWidth * scale), Math.round(height * scale), bounds);
  const at = v => (start + (hem - start) * v) / (analysis.rows.length - 1);
  const body = () => [center - bodyWidth * .39, center + bodyWidth * .39];
  const color = sampleColor(analysis, at(.1), at(.94), body, '#987b81');
  const sleeveColor = sampleColor(analysis, at(.33), at(.7),
    row => [row.rowLeft + bodyWidth * .04, center - bodyWidth * .51], color);
  const hemColor = sampleColor(analysis, at(.81), at(.97), body, color);
  return { kind: 'top', color, sleeveColor, hemColor, front, sleeve: sleevePair(analysis, left, right),
    hasSleeves: true, longSleeves: true, shape: { waistY: 1, sourceWaistY: 1, hemWidthRatio: 1,
      profile: hooded ? 'hooded' : 'sweater', bodyWidth, bodyHeight: height } };
}

/** Fit an opaque, top-down front texture to the selected garment kind. */
export function fitGarment(analysis, kind = analysis?.kind) {
  if (!analysis?.image || !analysis?.rows || !KINDS.has(kind)) return null;
  if (kind === 'top' && analysis.panels) {
    const top = fitLongTop(analysis);
    if (top) return top;
  }
  const { rows, baseWidth, dressBodiceWidth, waistIndex, hemWidth } = analysis;
  const waist = rows[waistIndex];
  const center = kind === 'dress' ? (waist.bodyLeft + waist.bodyRight) / 2 : analysis.center;
  const bandWidth = quantile(between(rows, 0.05, 0.19).map(row => row.width), 0.7);
  const bodyWidth = kind === 'skirt' ? bandWidth : kind === 'dress' ? dressBodiceWidth : baseWidth;
  const centerAt = torsoCenter(analysis, kind, center, bodyWidth);
  const { hasSleeves, longSleeves } = estimateSleeves(analysis, kind, bodyWidth);
  const sourceWaistY = kind === 'dress' ? waistIndex / (rows.length - 1) : kind === 'skirt' ? 0 : 1;
  const bodyRange = (_, row) => [centerAt(row) - bodyWidth * 0.42, centerAt(row) + bodyWidth * 0.42];
  const color = sampleColor(analysis, 0.14, kind === 'dress' ? sourceWaistY : 0.75, bodyRange, '#987b81');
  const leftSleeve = (row, index) => [row.rowLeft, centerAt(index) - bodyWidth * 0.51];
  const rightSleeve = (row, index) => [centerAt(index) + bodyWidth * 0.51, row.rowRight];
  const sleeveColor = hasSleeves
    ? sampleColor(analysis, 0.12, longSleeves ? 0.68 : 0.42, leftSleeve,
      sampleColor(analysis, 0.12, 0.42, rightSleeve, color))
    : color;
  const hemColor = sampleColor(analysis, 0.69, 0.92, row => [row.bodyLeft, row.bodyRight], color);
  const front = paintTexture(analysis, kind, center, bodyWidth, centerAt);
  // A narrow pair of straps can be a different colour than the bodice.
  // Require a run of split rows so a rounded neck does not look like straps.
  let strapColor;
  if (kind === 'dress' && !hasSleeves) {
    const shoulder = between(rows, 0.015, 0.105);
    const thin = shoulder.filter(r => r.width < bodyWidth * 0.25 &&
      Math.abs((r.bodyLeft + r.bodyRight) / 2 - center) > bodyWidth * 0.14);
    if (thin.length >= shoulder.length / 2 && thin.some(r => r.rowLeft < center && r.rowRight > center)) {
      strapColor = sampleColor(analysis, 0.03, 0.095, row =>
        [row.bodyLeft, row.bodyRight], color, true);
    }
  }
  const sleeve = hasSleeves ? paintSleeve(analysis, kind, centerAt, bodyWidth, longSleeves) : null;
  const waistY = kind === 'dress' ? FITTED_WAIST : sourceWaistY;
  return { kind, color, sleeveColor, hemColor, strapColor, hasSleeves, longSleeves, front, sleeve,
    shape: { waistY, sourceWaistY, hemWidthRatio: hemWidth / Math.max(1, bodyWidth) } };
}
