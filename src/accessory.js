const ACCESSORIES = new Set(['bag', 'shoes']);
const MAX_TEXTURE_SIDE = 400;
const FOREGROUND = 3;

const mix = (start, end, fraction) => start + (end - start) * fraction;
const rgb = hex => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));

function quantile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.round((sorted.length - 1) * fraction)];
}

function band(columns, start, end) {
  return columns.slice(Math.round((columns.length - 1) * start), Math.round((columns.length - 1) * end) + 1);
}

export function visibleInk({ image: { data, width }, background, mask }) {
  const reference = [0, 0, 0];
  return (x, y) => {
    const index = y * width + x;
    if (mask[index] !== FOREGROUND) return false;
    if (background.transparent) return true;
    // The clothing mask intentionally fills enclosed holes to keep pale prints.
    // Recheck against the backdrop when tracing openings and outer edges.
    const offset = index * 4;
    background.backdrop(x, y, reference);
    return (data[offset] - reference[0]) ** 2 + (data[offset + 1] - reference[1]) ** 2
      + (data[offset + 2] - reference[2]) ** 2 > background.cutoff;
  };
}

function traceColumns(analysis, visible) {
  const { left, right, top, bottom } = analysis;
  const gap = Math.max(1, Math.round((bottom - top) * 0.012));
  const columns = [];
  for (let x = left; x <= right; x += 1) {
    let start = top;
    let last = top - gap - 2;
    let objectTop = bottom;
    let faceTop = top;
    let faceBottom = top - 1;
    for (let y = top; y <= bottom; y += 1) {
      if (!visible(x, y)) continue;
      if (y - last > gap + 1) start = y;
      objectTop = Math.min(objectTop, y);
      last = y;
      if (y - start >= faceBottom - faceTop) {
        faceTop = start;
        faceBottom = y;
      }
    }
    if (faceBottom >= faceTop) columns.push({ x, top: faceTop, bottom: faceBottom, objectTop });
  }
  return columns;
}

function trimColumns(columns, fraction, minRun = 1) {
  if (columns.length < 12) return [];
  const threshold = Math.max(4, quantile(columns.map(column => column.bottom - column.top), 0.8) * fraction);
  let start = -1, end = -1, run = 0;
  for (const [i, col] of columns.entries()) {
    if (i && col.x !== columns[i - 1].x + 1) run = 0;
    run = col.bottom - col.top >= threshold ? run + 1 : 0;
    if (run >= minRun) {
      if (start < 0) start = i - run + 1;
      end = i;
    }
  }
  return start === -1 ? [] : columns.slice(start, end + 1);
}

export function dominantColor(image, sample, fallback) {
  const bins = new Map();
  let dominant;
  function add(x, y) {
    const index = (y * image.width + x) * 4;
    const r = image.data[index];
    const g = image.data[index + 1];
    const b = image.data[index + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bin = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bins.set(key, bin);
    bin.count += 1;
    bin.r += r;
    bin.g += g;
    bin.b += b;
    if (!dominant || bin.count > dominant.count) dominant = bin;
  }
  sample(add);
  if (!dominant) return fallback;
  return '#' + [dominant.r, dominant.g, dominant.b]
    .map(channel => Math.round(channel / dominant.count).toString(16).padStart(2, '0')).join('');
}

function colorBand(analysis, columns, start, end, fallback) {
  return dominantColor(analysis.image, add => {
    for (const { x, top, bottom } of band(columns, 0.07, 0.93)) {
      for (let y = Math.round(mix(top, bottom, start)); y <= mix(top, bottom, end); y += 2) {
        if (analysis.mask[y * analysis.image.width + x] === FOREGROUND) add(x, y);
      }
    }
  }, fallback);
}

function texture(columns, sourceHeight) {
  const sourceWidth = columns.at(-1).x - columns[0].x + 1;
  const scale = Math.min(1, MAX_TEXTURE_SIDE / Math.max(sourceHeight, sourceWidth));
  const width = Math.max(2, Math.round(sourceWidth * scale));
  const height = Math.max(2, Math.round(sourceHeight * scale));
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function copyPixel(source, from, target, to) {
  target[to] = source[from];
  target[to + 1] = source[from + 1];
  target[to + 2] = source[from + 2];
  target[to + 3] = 255;
}

export function paintPanel(analysis, columns, first, last, color) {
  const front = texture(columns, last - first + 1);
  const { width, height, data } = front;
  const fallback = rgb(color);
  const inset = Math.max(1, Math.round(width * 0.012));
  for (let y = 0; y < height; y += 1) {
    const row = Math.round(mix(first, last, y / (height - 1)));
    const offset = row * analysis.image.width;
    const output = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const column = columns[Math.round(x / (width - 1) * (columns.length - 1))];
      const from = offset + column.x;
      if (row >= column.top && row <= column.bottom && analysis.mask[from] === FOREGROUND) {
        copyPixel(analysis.image.data, from * 4, data, output + x * 4);
      }
    }
    // Extend color across rounded edges and the crescent scoop without
    // stretching the design inside the cutout. Start just inside the edge.
    let previous = -1;
    let runStart = 0;
    for (let x = 0; x < width; x += 1) {
      const to = output + x * 4;
      if (data[to + 3]) {
        if (previous !== x - 1) runStart = x;
        previous = x;
        continue;
      }
      const firstGap = x;
      while (x + 1 < width && !data[output + (x + 1) * 4 + 3]) x += 1;
      const next = x + 1;
      const before = previous < 0 ? -1 : Math.max(runStart, previous - inset);
      let after = next;
      while (after < next + inset && after + 1 < width && data[output + (after + 1) * 4 + 3]) after += 1;
      for (let gap = firstGap; gap <= x; gap += 1) {
        const target = output + gap * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          const left = before >= 0 ? data[output + before * 4 + channel] : undefined;
          const right = after < width ? data[output + after * 4 + channel] : undefined;
          data[target + channel] = left !== undefined && right !== undefined
            ? mix(left, right, (gap - firstGap + 1) / (x - firstGap + 2))
            : left ?? right ?? fallback[channel];
        }
        data[target + 3] = 255;
      }
    }
  }
  return front;
}

function paintShoe(analysis, columns, sourceHeight) {
  const front = texture(columns, sourceHeight);
  const { width, height, data } = front;
  const source = analysis.image;
  for (let x = 0; x < width; x += 1) {
    const column = columns[Math.round(x / (width - 1) * (columns.length - 1))];
    const { objectTop: top, bottom } = column;
    const offset = column.x;
    for (let y = 0; y < height; y += 1) {
      const sourceRow = Math.round(mix(top, bottom, y / (height - 1)));
      let from = sourceRow * source.width + offset;
      // Repeat the nearest visible pixel if a pale stripe or a small cutout
      // interrupted the mask. Carrying alpha through would cut a hole in the mesh.
      for (let delta = 1; analysis.mask[from] !== FOREGROUND && delta <= bottom - top; delta += 1) {
        const before = from - delta * source.width;
        const after = from + delta * source.width;
        if (sourceRow + delta <= bottom && analysis.mask[after] === FOREGROUND) from = after;
        else if (sourceRow - delta >= top && analysis.mask[before] === FOREGROUND) from = before;
      }
      const target = (y * width + x) * 4;
      copyPixel(source.data, from * 4, data, target);
    }
  }
  return front;
}

function trimHandleJoints(analysis, columns, visible, color, trimColor, depth) {
  const body = rgb(color);
  const trim = rgb(trimColor);
  if (trim.reduce((sum, value, i) => sum + (value - body[i]) ** 2, 0) < 46 ** 2) return columns;
  const { data, width } = analysis.image;
  return columns.map(column => {
    const { x, top, bottom } = column;
    const stop = Math.min(bottom, top + Math.ceil(depth * 0.16));
    let y = top;
    while (y < stop) {
      const offset = (y * width + x) * 4;
      const distance = trim.reduce((sum, value, i) => sum + (value - data[offset + i]) ** 2, 0);
      if (visible(x, y) && distance > 22 ** 2) break;
      y += 1;
    }
    return { x, top: y, bottom };
  });
}

function bagFace(analysis) {
  const visible = visibleInk(analysis);
  // A shoulder strap hanging next to a bag can be long enough to survive
  // foreground extraction. Use the first sustained run of panel-height
  // columns on each side, keeping a narrow lip on curved bags.
  const traced = traceColumns(analysis, visible);
  const outline = trimColumns(traced, 0.38, Math.max(2, Math.ceil(traced.length * 0.04)));
  if (outline.length < 12) return null;
  const radius = Math.max(2, Math.round(outline.length * 0.058));
  const tops = outline.map((column, index) => {
    const around = outline.slice(Math.max(0, index - radius), index + radius + 1);
    return quantile(around.map(item => item.top), 0.58);
  });
  const frontDepth = quantile(outline.map((column, index) => column.bottom - tops[index]), 0.65);
  if (frontDepth < 10) return null;

  const center = quantile(band(tops, 0.4, 0.6), 0.5);
  const sideTop = Math.max(quantile(band(tops, 0.16, 0.34), 0.68),
    quantile(band(tops, 0.66, 0.84), 0.68));
  const crescent = center - sideTop > frontDepth * 0.065;
  const straightTop = quantile(band(tops, 0.13, 0.87), 0.88) + Math.round(frontDepth * 0.007);
  const panel = outline.map((column, index) => {
    const u = index / (outline.length - 1);
    // A thin curved handle can touch the body over several neighboring
    // columns. Follow the scoop when it extends substantially above the lip.
    const scoopTop = crescent ? center - (center - sideTop) * ((u - 0.5) / 0.22) ** 2 : straightTop;
    const top = Math.min(column.bottom, Math.max(column.top, tops[index], Math.round(scoopTop)));
    return { ...column, top };
  });

  const color = colorBand(analysis, panel, 0.13, 0.79, '#987b81');
  const trimColor = dominantColor(analysis.image, add => {
    const clearance = Math.max(2, Math.round(frontDepth * 0.033));
    for (const { x, top } of band(panel, 0.05, 0.95)) {
      for (let y = analysis.top; y < Math.min(top, center) - clearance; y += 2) {
        if (visible(x, y)) add(x, y);
      }
    }
  }, color);
  const columns = trimHandleJoints(analysis, panel, visible, color, trimColor, frontDepth);
  const first = quantile(columns.map(column => column.top), 0.08);
  const last = quantile(columns.map(column => column.bottom), 0.92);
  if (last - first < 9) return null;
  const front = paintPanel(analysis, columns, first, last, color);
  return { front, color, trimColor, variant: crescent ? 'crescent' : 'satchel' };
}

function shoeSide(analysis) {
  const { mask, image: { width } } = analysis;
  const columns = trimColumns(traceColumns(analysis, (x, y) => mask[y * width + x] === FOREGROUND), 0.16);
  if (columns.length < 12) return null;
  const span = columns.at(-1).x - columns[0].x + 1;
  const thickness = column => column.bottom - column.top + 1;
  const profile = columns.map(thickness);
  const height = quantile(profile, 0.96);
  if (height < 9 || height > span * 0.8) return null;

  // The end that tapers soonest is usually the toe. Sample close to each end
  // so a vamp, bow or laces in the middle have less influence.
  const left = quantile(band(columns, 0.05, 0.16).map(thickness), 0.44);
  const right = quantile(band(columns, 0.84, 0.95).map(thickness), 0.44);
  const toeLeft = left <= right;
  const color = colorBand(analysis, columns, 0.20, 0.64, '#987b81');
  const trimColor = colorBand(analysis, columns, 0.92, 0.985, color);
  const front = paintShoe(analysis, columns, height);
  return { front, color, trimColor, variant: height / span > 0.33 ? 'sneaker' : 'flat', toeLeft };
}

/**
 * Fit one upright bag front or one upright shoe side on a plain or transparent backdrop.
 * Returns opaque row-major RGBA. X follows the photo in both textures.
 * Bag Y uses the front panel's photo bounds, extending edge pixels outside the cutout.
 * Shoe Y runs from the upper at the first row to the outsole at the last row, per column.
 */
export function fitAccessory(analysis, kind) {
  if (!analysis?.image || !analysis.mask || !analysis.background || !ACCESSORIES.has(kind)) return null;
  return kind === 'bag' ? bagFace(analysis) : shoeSide(analysis);
}
