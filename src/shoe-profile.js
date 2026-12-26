import { inspectGarment } from './garment.js';

const MAX_SOURCE_SIDE = 1200;
const MAX_PROFILE_SIDE = 320;
const FOREGROUND = 3;
const SUPPORT_OFFSETS = [-4, -2, 2, 4];

const isPale = (r, g, b) => Math.min(r, g, b) >= 165 && Math.max(r, g, b) - Math.min(r, g, b) <= 48;

function paleBackdrop({ data, width, height }) {
  const step = Math.max(1, Math.floor((width + height) / 180));
  let pale = 0;
  let total = 0;
  const base = [0, 0, 0];
  function sample(x, y) {
    const i = (y * width + x) * 4;
    total += 1;
    if (data[i + 3] < 128 || !isPale(data[i], data[i + 1], data[i + 2])) return;
    pale += 1;
    for (let channel = 0; channel < 3; channel += 1) base[channel] += data[i + channel];
  }
  for (let x = 0; x < width; x += step) {
    sample(x, 0);
    sample(x, height - 1);
  }
  for (let y = 0; y < height; y += step) {
    sample(0, y);
    sample(width - 1, y);
  }
  return pale >= 0.85 * total ? base.map(value => value / pale) : null;
}

function luminanceGrid(image) {
  const { data, width, height } = image;
  const scale = Math.min(1, MAX_PROFILE_SIDE / Math.max(width, height));
  const columns = Math.round(width * scale);
  const rows = Math.round(height * scale);
  const values = new Float32Array(columns * rows);
  const xScale = width / columns;
  const yScale = height / rows;
  for (let y = 0; y < rows; y += 1) {
    const top = Math.floor(y * yScale);
    const bottom = Math.floor((y + 1) * yScale);
    for (let x = 0; x < columns; x += 1) {
      const left = Math.floor(x * xScale);
      const right = Math.floor((x + 1) * xScale);
      let luminance = 0;
      for (let yy = top; yy < bottom; yy += 1) {
        for (let xx = left; xx < right; xx += 1) {
          const i = (yy * width + xx) * 4;
          luminance += (data[i] + 2 * data[i + 1] + data[i + 2]) * 0.25;
        }
      }
      values[y * columns + x] = luminance / ((right - left) * (bottom - top));
    }
  }
  return { values, width: columns, height: rows };
}

function horizontalEdges({ values, width, height }) {
  const edges = new Float32Array(values.length);
  const surroundings = [];
  const margin = Math.max(3, Math.round(Math.min(width, height) * 0.06));
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      const i = y * width + x;
      const change = Math.abs((values[i + width] + values[i + width * 2]
        - values[i - width] - values[i - width * 2]) * 0.5);
      edges[i] = change;
      if (x < margin || x >= width - margin || y < margin || y >= height - margin) surroundings.push(change);
    }
  }
  surroundings.sort((a, b) => a - b);
  const threshold = Math.max(2.55, surroundings[Math.floor(surroundings.length * 0.91)] * 1.6 + 1.15);
  return { edges, threshold };
}

function collectProfiles(grid) {
  const { width, height } = grid;
  if (width < 18 || height < 14) return [];
  const { edges, threshold } = horizontalEdges(grid);
  const minDepth = Math.max(7, Math.round(width * 0.017));
  const profiles = Array(width).fill(null);

  function supported(x, y) {
    let matching = 0;
    for (const shift of SUPPORT_OFFSETS) {
      const origin = y * width + x + shift;
      for (let dy = -3; dy <= 3; dy += 1) {
        if (edges[origin + dy * width] >= threshold) {
          matching += 1;
          break;
        }
      }
    }
    return matching >= 3;
  }

  for (let x = 5; x < width - 5; x += 1) {
    let top = height;
    let bottom = 0;
    for (let y = 3; y < height - 3; y += 1) {
      if (edges[y * width + x] < threshold || !supported(x, y)) continue;
      top = Math.min(top, y + 1);
      bottom = Math.max(bottom, y - 1);
    }
    if (bottom - top >= minDepth) profiles[x] = { x, top, bottom };
  }
  return profiles;
}

function bestSpan(profiles) {
  const bridge = Math.max(2, Math.round(profiles.length * 0.045));
  let start = 0;
  let previous = -bridge - 2;
  let first = 0;
  let last = -1;
  for (let x = 0; x < profiles.length; x += 1) {
    if (!profiles[x]) continue;
    if (x - previous > bridge + 1) start = x;
    previous = x;
    if (x - start > last - first) {
      first = start;
      last = x;
    }
  }
  const best = profiles.slice(first, last + 1);
  if (best.length < profiles.length * 0.23 || best.filter(Boolean).length < best.length * 0.8) return [];
  // A few weak columns can interrupt an otherwise continuous outline.
  let known = best[0];
  for (let i = 1; i < best.length; i += 1) {
    if (!best[i]) continue;
    const next = best[i];
    for (let x = known.x + 1; x < next.x; x += 1) {
      const portion = (x - known.x) / (next.x - known.x);
      best[x - best[0].x] = {
        x,
        top: Math.round(known.top + portion * (next.top - known.top)),
        bottom: Math.round(known.bottom + portion * (next.bottom - known.bottom)),
      };
    }
    known = next;
  }
  return best;
}

function trimContactShadow(grid, columns) {
  const { values, width, height } = grid;
  const minimum = Math.max(4, Math.round(height * 0.012));
  const proposed = columns.map(column => {
    const { x, top, bottom } = column;
    const depth = bottom - top;
    const light = y => values[y * width + x];
    const reference = Math.max(light(top + Math.round(depth * 0.49)), light(top + Math.round(depth * 0.64)));
    const shadow = reference - Math.max(21, reference * 0.10);
    for (let y = top + Math.round(depth * 0.56); y < bottom; y += 1) {
      if (light(y) >= shadow) continue;
      const start = y;
      let darkest = light(y);
      while (y < bottom && light(y + 1) < shadow) {
        y += 1;
        darkest = Math.min(darkest, light(y));
      }
      if (y - start + 1 < minimum || bottom - y > minimum * 2) continue;
      // Ground shadows gradually lighten underneath the contact edge. Keep
      // a dark outsole if it has a crisp edge against the pale backdrop.
      const recovery = light(Math.min(height - 1, y + 2)) - light(y - 1);
      if (recovery < (reference - darkest) * 0.82) return { ...column, bottom: start - 1 };
    }
    return column;
  });
  // Skip isolated dark details: a grounding shadow extends for several
  // adjacent columns. Narrow cuts can sever a printed outsole stripe.
  const coherence = Math.max(4, Math.round(columns.length * 0.045));
  return proposed.map((column, i) => {
    if (column === columns[i]) return column;
    let nearby = 0;
    for (let x = Math.max(0, i - coherence); x <= Math.min(columns.length - 1, i + coherence); x += 1) {
      if (proposed[x] !== columns[x]) nearby += 1;
    }
    return nearby >= coherence + 1 ? column : columns[i];
  });
}

function smoothProfile(columns) {
  const smoothed = columns.map((column, i) => {
    const local = columns.slice(Math.max(0, i - 3), i + 4);
    const mid = Math.floor(local.length / 2);
    return {
      x: column.x,
      top: local.map(item => item.top).sort((a, b) => a - b)[mid],
      bottom: local.map(item => item.bottom).sort((a, b) => a - b)[mid],
    };
  });
  const depths = smoothed.map(({ top, bottom }) => bottom - top).sort((a, b) => a - b);
  const minimum = Math.max(6, depths[Math.floor(depths.length / 2)] * 0.26);
  const hasSide = ({ top, bottom }) => bottom - top >= minimum;
  const trimmed = smoothed.slice(smoothed.findIndex(hasSide), smoothed.findLastIndex(hasSide) + 1);
  return trimmed.map((column, i) => {
    const window = trimmed.slice(Math.max(0, i - 2), i + 3);
    const mean = bound => window.reduce((sum, item) => sum + item[bound], 0) / window.length;
    return { x: column.x, top: mean('top'), bottom: mean('bottom') };
  });
}

function paleSurface(image, grid, columns) {
  const { data, width, height } = image;
  let pale = 0;
  let total = 0;
  for (let i = Math.floor(columns.length * 0.08); i < columns.length * 0.92; i += 3) {
    const { x, top, bottom } = columns[i];
    const column = Math.floor(x * width / grid.width);
    for (const portion of [0.23, 0.37, 0.51, 0.65, 0.78]) {
      const row = Math.floor((top + (bottom - top) * portion) * height / grid.height);
      const offset = (row * width + column) * 4;
      total += 1;
      if (data[offset + 3] >= 128 && isPale(data[offset], data[offset + 1], data[offset + 2])) pale += 1;
    }
  }
  return pale >= total * 0.69;
}

function restoreMask(image, grid, columns, normal, base) {
  const { width, height } = image;
  const xScale = width / grid.width;
  const yScale = height / grid.height;
  const first = columns[0].x;
  const left = Math.round(first * xScale);
  const right = Math.min(width - 1, Math.ceil((columns.at(-1).x + 1) * xScale) - 1);
  if (normal && right - left < (normal.right - normal.left) * 0.86) return normal;

  const mask = new Uint8Array(width * height);
  let top = height;
  let bottom = 0;
  let area = 0;
  let restored = 0;
  for (let x = left; x <= right; x += 1) {
    const offset = Math.max(0, Math.min(columns.length - 1, x / xScale - first));
    const index = Math.floor(offset);
    const profile = columns[index];
    const next = columns[index + 1] ?? profile;
    const fraction = offset - index;
    const from = Math.round((profile.top + (next.top - profile.top) * fraction) * yScale);
    const to = Math.min(height - 1, Math.round((profile.bottom + (next.bottom - profile.bottom) * fraction) * yScale));
    top = Math.min(top, from);
    bottom = Math.max(bottom, to);
    area += to - from + 1;
    for (let y = from; y <= to; y += 1) {
      const i = y * width + x;
      mask[i] = FOREGROUND;
      if (normal?.mask[i] !== FOREGROUND) restored += 1;
    }
  }
  const aspect = (bottom - top) / (right - left);
  const fill = area / ((right - left + 1) * (bottom - top + 1));
  const normalShadow = normal && normal.bottom - bottom > Math.max(4, (bottom - top) * 0.065);
  if (aspect < 0.17 || aspect > 0.65 || fill < 0.53 || (restored < area * 0.06 && !normalShadow)) return normal;
  return {
    image, mask, left, right, top, bottom,
    background: normal?.background ?? {
      transparent: false,
      cutoff: 11 ** 2,
      backdrop(_x, _y, output) {
        for (let channel = 0; channel < 3; channel += 1) output[channel] = base[channel];
      },
    },
  };
}

/** Inspect a shoe side, recovering a pale upper whose boundary blends into its backdrop. */
export function inspectShoe(image) {
  const { width, height, data } = image ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 12 || height < 12
    || width > MAX_SOURCE_SIDE || height > MAX_SOURCE_SIDE
    || !(data instanceof Uint8ClampedArray) || data.length !== width * height * 4) return null;
  const normal = inspectGarment(image, { detectTops: false });
  if (normal?.background.transparent) return normal;
  const base = paleBackdrop(image);
  if (!base) return normal;
  const grid = luminanceGrid(image);
  const span = bestSpan(collectProfiles(grid));
  if (!span.length) return normal;
  const columns = smoothProfile(trimContactShadow(grid, span));
  return columns.length && paleSurface(image, grid, columns) ? restoreMask(image, grid, columns, normal, base) : normal;
}
