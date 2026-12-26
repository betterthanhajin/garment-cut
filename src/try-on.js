// A frontal, articulated texture warp. Positions are in photo pixels. The
// cutout supplies the actual collar, buttons, artwork, cuffs and alpha holes.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const between = (a, b, t) => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) });
const validBuffer = image => Number.isInteger(image?.width) && Number.isInteger(image.height)
  && image.width > 0 && image.height > 0 && image.width <= 1200 && image.height <= 1200
  && image.data instanceof Uint8ClampedArray
  && image.data.length === 4 * image.width * image.height;
const prepared = new WeakMap();
const contactInk = { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 70]) };

// Find the persistent side seam. A flat-lay sleeve may meet the body along
// a gap, a strong change of material, or a barely visible stitched line.
function seam(image, side, hem) {
  const { width, data } = image;
  const offset = Math.max(1, Math.round(width * .005));
  const step = Math.max(1, Math.floor(hem / 60));
  let best = -Infinity, bestX = 0;
  for (let k = 1; k < width * .43; k++) {
    const x = side < 0 ? k : width - 1 - k;
    let score = 0;
    for (let y = Math.floor(.31 * hem); y < .96 * hem; y += step) {
      const inside = 4 * (y * width + clamp(x - side * offset, 0, width - 1));
      const outside = 4 * (y * width + clamp(x + side * offset, 0, width - 1));
      if (data[inside + 3] < 100) continue;
      const edge = Math.abs(data[inside] - data[outside])
        + Math.abs(data[inside + 1] - data[outside + 1])
        + Math.abs(data[inside + 2] - data[outside + 2]);
      score += data[outside + 3] < 100 ? 1.25 : Math.min(1, edge / 125);
    }
    score *= step / (.65 * hem);
    score -= 1.1 * Math.abs(k / width - .17);
    if (score > best) { best = score; bestX = x; }
  }
  return bestX;
}

// Resample across the width of each source sleeve before bending it. In a
// T-shaped flat lay the cuff is at the far side of the photo, so sample
// columns instead of rows to keep stripes and cuffs in their proper order.
function sleeveTexture(image, rows, side, boundary) {
  if (rows.length < 2) return null;
  const widest = Math.max(...rows.map(row => Math.abs(row.outer - row.inner)));
  const across = widest > (rows.at(-1).y - rows[0].y) * .92;
  const crossSections = [];
  if (across) {
    for (let x = boundary + side; x >= 0 && x < image.width; x += side) {
      let top = rows[0].y, bottom = rows.at(-1).y;
      while (top < bottom && image.data[(top * image.width + x) * 4 + 3] < 80) top++;
      while (bottom > top && image.data[(bottom * image.width + x) * 4 + 3] < 80) bottom--;
      if (bottom > top) crossSections.push([x, side < 0 ? top : bottom, side < 0 ? bottom : top]);
    }
  } else {
    for (const row of rows) crossSections.push([row.y, Math.min(row.inner, row.outer), Math.max(row.inner, row.outer)]);
  }
  if (crossSections.length < 2) return null;
  const width = Math.max(2, Math.min(220, Math.ceil(Math.max(...crossSections.map(r => Math.abs(r[1] - r[2]))))));
  const height = crossSections.length;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const [along, left, right] = crossSections[y];
    const sample = cross => (across ? cross * image.width + along : along * image.width + cross) * 4;
    // Flat-lay segmentation can retain a few pale backdrop pixels along
    // dark fabric. Trim only a thin, locally brighter rim at the outside.
    const outside = side < 0 ? left : right, inside = side < 0 ? right : left;
    const direction = Math.sign(inside - outside);
    const reference = sample(Math.round(mix(outside, inside, .39)));
    const rgb = image.data;
    const ramp = Math.min(Math.abs(inside - outside) * .35, Math.max(3, image.width * .019));
    let trim = 0;
    while (trim < ramp) {
      const edge = sample(outside + direction * trim);
      const brightness = (rgb[edge] - rgb[reference] + rgb[edge + 1] - rgb[reference + 1]
        + rgb[edge + 2] - rgb[reference + 2]) / 3;
      if (brightness < 29) break;
      trim++;
    }
    const first = side < 0 ? left + direction * trim : left;
    const last = side > 0 ? right + direction * trim : right;
    for (let x = 0; x < width; x++) {
      const cross = Math.round(mix(first, last, mix(.055, .956, x / (width - 1))));
      const i = (across ? cross * image.width + along : along * image.width + cross) * 4;
      const j = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) data[j + c] = image.data[i + c];
    }
  }
  return { width, height, data };
}

function prepare(image, sleeves) {
  const cached = prepared.get(image);
  if (cached?.sleeves === sleeves) return cached;
  const { width, height, data } = image;
  const midpoint = Math.floor(width / 2);
  const opaque = (x, y) => data[(y * width + x) * 4 + 3] > 80;
  let hem = height - 1;
  while (hem >= 0 && ![.4, .5, .6].some(u => opaque(Math.floor(u * width), hem))) hem--;
  if (hem < 3 || width < 4) return null;
  const left = sleeves === 'none' ? -.5 : seam(image, -1, hem);
  const right = sleeves === 'none' ? width - .5 : seam(image, 1, hem);
  const span = right - left;
  let crown = 0;
  while (crown < hem && !opaque(midpoint, crown)) crown++;
  let topWidth = 0;
  if (crown < hem * .035) {
    const y = Math.min(hem, crown + Math.max(1, Math.round(.012 * hem)));
    for (let x = midpoint; x >= 0 && opaque(x, y); x--) topWidth++;
    for (let x = midpoint + 1; x < width && opaque(x, y); x++) topWidth++;
  }
  // A tall, narrow crown on a closed jacket is the back of its collar.
  // The wearer occupies the opening in front of that back panel.
  const collar = topWidth / span > .12 && topWidth / span < .51 ? topWidth / span : 0;
  const arms = [];
  if (sleeves !== 'none') {
    for (const side of [-1, 1]) {
      const boundary = side < 0 ? left : right;
      const rows = [];
      for (let y = 0; y < height; y++) {
        let outer = side < 0 ? 0 : width - 1;
        while (side * (outer - boundary) >= 0 && !opaque(outer, y)) outer -= side;
        if (side * (outer - boundary) < Math.max(1, span * .012)) continue;
        let inner = outer;
        while (side * (inner - boundary) > 0 && opaque(inner - side, y)) inner -= side;
        if (Math.abs(inner - outer) >= 1) rows.push({ y, inner, outer });
      }
      arms.push({ rootY: rows[0]?.y ?? 0, image: sleeveTexture(image, rows, side, boundary) });
    }
  }
  const result = { sleeves, hem, left, right, span, collar, arms };
  prepared.set(image, result);
  return result;
}

// Rasterize connected strips with barycentric UVs and premultiplied bilinear
// sampling. Transparent source pixels must not leave a dark fringe on skin.
function triangle(dst, src, a, b, c) {
  const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y;
  const det = bx * cy - by * cx;
  if (Math.abs(det) < .0001) return;
  // On a shared edge exactly one triangle owns the pixel. This matters
  // for translucent material, which would otherwise be composited twice.
  const ownsEdge = (x, y) => (det > 0 ? 1 : -1) * (y || -x) < 0;
  const ownP = ownsEdge(-cx, -cy), ownQ = ownsEdge(bx, by), ownR = ownsEdge(cx - bx, cy - by);
  const epsilon = 1e-9;
  const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x)));
  const x1 = Math.min(dst.width - 1, Math.floor(Math.max(a.x, b.x, c.x)));
  const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y)));
  const y1 = Math.min(dst.height - 1, Math.floor(Math.max(a.y, b.y, c.y)));
  const stride = 4 * src.width;
  const s = src.data, d = dst.data;
  for (let y = y0; y <= y1; y++) {
    const dy = y - a.y;
    let p = ((x0 - a.x) * cy - dy * cx) / det;
    let q = (bx * dy - by * (x0 - a.x)) / det;
    for (let x = x0; x <= x1; x++, p += cy / det, q -= by / det) {
      const r = 1 - p - q;
      if (p < -epsilon || q < -epsilon || r < -epsilon
        || p <= epsilon && !ownP || q <= epsilon && !ownQ || r <= epsilon && !ownR) continue;
      const u = clamp(a.u * r + b.u * p + c.u * q, 0, src.width - 1);
      const v = clamp(a.v * r + b.v * p + c.v * q, 0, src.height - 1);
      const ix = Math.floor(u), iy = Math.floor(v);
      const fx = u - ix, fy = v - iy;
      const i = iy * stride + ix * 4;
      const j = ix + 1 < src.width ? i + 4 : i;
      const down = iy + 1 < src.height ? stride : 0;
      const w0 = (1 - fx) * (1 - fy) * s[i + 3], w1 = fx * (1 - fy) * s[j + 3];
      const w2 = (1 - fx) * fy * s[i + down + 3], w3 = fx * fy * s[j + down + 3];
      const total = w0 + w1 + w2 + w3;
      const opacity = total / 255 * clamp(a.edge * r + b.edge * p + c.edge * q, 0, 1);
      if (opacity <= 0) continue;
      const k = (y * dst.width + x) * 4;
      if (src === contactInk) {
        for (let n = 0; n < 3; n++) d[k + n] *= 1 - opacity;
        continue;
      }
      const background = (1 - opacity) * d[k + 3] / 255;
      const outAlpha = opacity + background;
      const shade = (a.shade * r + b.shade * p + c.shade * q) * opacity / total;
      for (let n = 0; n < 3; n++) {
        const texel = w0 * s[i + n] + w1 * s[j + n] + w2 * s[i + down + n] + w3 * s[j + down + n];
        d[k + n] = (texel * shade + d[k + n] * background) / outAlpha;
      }
      d[k + 3] = outAlpha * 255;
    }
  }
}

function strip(dst, src, nx, ny, vertex) {
  let previous;
  for (let j = 0; j <= ny; j++) {
    const row = Array.from({ length: nx + 1 }, (_, i) => vertex(i / nx, j / ny));
    if (previous) {
      for (let i = 0; i < nx; i++) {
        triangle(dst, src, previous[i], previous[i + 1], row[i]);
        triangle(dst, src, previous[i + 1], row[i + 1], row[i]);
      }
    }
    previous = row;
  }
}

function contactShadow(dst, boundary, image, dx, dy) {
  strip(dst, contactInk, 32, 3, (u, t) => {
    const p = boundary(u);
    const texel = (clamp(Math.round(p.v), 0, image.height - 1) * image.width
      + clamp(Math.round(p.u), 0, image.width - 1)) * 4;
    const fabric = image.data[texel + 3] / 255;
    return { x: p.x + dx * (t - .18), y: p.y + dy * (t - .18), u: 0, v: 0, shade: 1,
      edge: fabric * (1 - t) ** 2 * clamp(24 * Math.min(u, 1 - u), 0, 1) };
  });
}

function bodice(pattern, pose, width, height) {
  const { leftShoulder, rightShoulder, leftHip, rightHip } = pose;
  const shoulder = between(leftShoulder, rightShoulder, .5);
  const hip = between(leftHip, rightHip, .5);
  const dx = (rightShoulder.x - leftShoulder.x) / width;
  const dy = (rightShoulder.y - leftShoulder.y) / width;
  const ratio = width * pattern.hem / pattern.span / height;
  const hemLevel = clamp(.76 * ratio, .56, .98);
  const hipRatio = clamp(length(leftHip, rightHip) / width, .55, 1.35);
  const capLevel = pattern.arms.length ? clamp(
    (pattern.arms[0].rootY + pattern.arms[1].rootY) / (2 * pattern.hem) || .14, .07, .29) : .12;
  return (u, v) => {
    const side = u - .5, distance = Math.abs(side);
    const neckRise = pattern.collar ? .265 : .15;
    const lift = width / height;
    const level = v < capLevel
      ? mix(-neckRise, -.108, v / capLevel) * lift
      : mix(-.108 * lift, hemLevel, (v - capLevel) / (1 - capLevel));
    const center = between(shoulder, hip, level);
    const broad = pattern.sleeves === 'none' ? .91 : 1.01;
    const hemWidth = clamp(hipRatio + .10, .82, 1.15);
    const fullness = Math.sin(Math.PI * clamp((v - .18) / .82, 0, 1));
    const half = mix(broad, hemWidth, v) + .095 * fullness;
    const cylinder = .5 * Math.sin(1.03 * 2 * side) / Math.sin(1.03);
    const horizontal = mix(side, cylinder, .8 * fullness) * half * width;
    const fall = .024 * width * (1 - 4 * side * side) * v * v;
    const cutWidth = pattern.collar * .47;
    const neckDepth = pattern.collar ? .142 * (1 - (distance / cutWidth) ** 1.6) : -1;
    const edge = Math.min((v - neckDepth) * height, (1 - v) * height,
      (.5 - distance) * width, v * height);
    return { x: center.x + dx * horizontal - dy * fall, y: center.y + dy * horizontal + dx * fall,
      u: mix(pattern.left, pattern.right, u), v: mix(.005, .985, v) * pattern.hem,
      shade: 1.025 - .19 * (2 * side) ** 2 - .032 * side,
      edge };
  };
}

// Transfer broad illumination from the original shirt while retaining the
// garment's hue and fine detail. Downsampling, chromaticity rejection and
// bounded contrast limit the influence of prints, skin and trouser fabric.
function torsoLight(person, surface, width) {
  const nx = 12, ny = 14;
  const colors = [], reference = [[], [], []];
  const radius = Math.max(1, Math.round(.037 * width));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = surface(i / nx, j / ny);
      const color = [0, 0, 0];
      for (const oy of [-radius, 0, radius]) {
        for (const ox of [-radius, 0, radius]) {
          const x = clamp(Math.round(p.x + ox), 0, person.width - 1);
          const y = clamp(Math.round(p.y + oy), 0, person.height - 1);
          for (let c = 0; c < 3; c++) color[c] += person.data[(y * person.width + x) * 4 + c] / 9;
        }
      }
      colors.push(color);
      if (i >= 4 && i <= 8 && j >= 5 && j <= 9) {
        for (let c = 0; c < 3; c++) reference[c].push(color[c]);
      }
    }
  }
  const base = reference.map(channel => channel.sort((a, b) => a - b)[12]);
  const sum = base[0] + base[1] + base[2] + 1;
  const gain = colors.map(rgb => {
    const total = rgb[0] + rgb[1] + rgb[2] + 1;
    const hue = Math.max(...rgb.map((value, c) => Math.abs(value / total - base[c] / sum)));
    const ratio = total / sum;
    if (hue > .095 || ratio < .64 || ratio > 1.42 || sum < 45) return 0;
    return clamp(.75 * (ratio - 1), -.145, .09);
  });
  return (u, v) => {
    const p = surface(u, v);
    const sx = u * nx, sy = v * ny, ix = Math.min(nx - 1, Math.floor(sx)), iy = Math.min(ny - 1, Math.floor(sy));
    const k = iy * (nx + 1) + ix;
    const light = mix(mix(gain[k], gain[k + 1], sx - ix),
      mix(gain[k + nx + 1], gain[k + nx + 2], sx - ix), sy - iy);
    const envelope = clamp(Math.min(7 * (v - .18), 8 * (.84 - v), 8 * u, 8 * (1 - u)), 0, 1);
    p.shade *= 1 + light * envelope;
    return p;
  };
}

// In a plain-background portrait a small pose error can leave a sliver of
// arm outside a fitted sleeve. Follow only a nearby, locally consistent
// background transition. Against a busy backdrop the landmarks stand alone.
function outerEase(person, x, y, side, width) {
  const iy = Math.round(y);
  if (iy < 0 || iy >= person.height) return 0;
  const offset = d => (iy * person.width + clamp(Math.round(x + side * d), 0, person.width - 1)) * 4;
  const data = person.data;
  const near = offset(.19 * width), far = offset(.31 * width);
  const difference = a => Math.max(Math.abs(data[a] - data[near]), Math.abs(data[a + 1] - data[near + 1]),
    Math.abs(data[a + 2] - data[near + 2]));
  if (difference(far) > 10) return 0;
  const max = Math.max(2, .14 * width);
  let inside = false;
  for (let i = -Math.ceil(.08 * width); i <= max; i++) {
    if (difference(offset(i)) > 18) inside = true;
    if (inside && difference(offset(i)) < 12 && difference(offset(i + 2)) < 12) {
      return Math.max(0, i + .023 * width);
    }
  }
  return 0;
}

// Pose estimators locate the joint under the skin, and their vertical
// placement varies. On a smooth backdrop several adjacent vertical rays
// can agree on the visible upper shoulder. Hair and busy scenes fall back.
function refineShoulder(image, point, side, width) {
  const offsets = [.035, .07, .105];
  const levels = [];
  const data = image.data;
  for (const offset of offsets) {
    const x = Math.round(point.x - side * offset * width);
    const top = Math.floor(point.y - .38 * width), bottom = Math.round(point.y - .025 * width);
    if (x < 0 || x >= image.width || top < 0 || bottom + 3 >= image.height) continue;
    const start = (top * image.width + x) * 4;
    const difference = y => {
      const index = (y * image.width + x) * 4;
      return Math.max(...[0, 1, 2].map(c => Math.abs(data[start + c] - data[index + c])));
    };
    if (difference(Math.floor(top + .075 * width)) > 11) continue;
    for (let y = Math.ceil(top + .085 * width); y <= bottom; y++) {
      if (difference(y) > 17 && difference(y + 2) > 18) {
        levels.push(y);
        break;
      }
    }
  }
  if (levels.length < 2 || Math.max(...levels) - Math.min(...levels) > .055 * width) return point;
  const observed = levels.sort((a, b) => a - b)[Math.floor(levels.length / 2)];
  return { x: point.x, y: clamp(observed + .075 * width, point.y - .145 * width, point.y) };
}

function sleeve(dst, pattern, arm, side, pose, width, short, bodyVertex, person) {
  const image = arm.image;
  if (!image) return;
  const name = side < 0 ? 'left' : 'right';
  const shoulder = pose[name + 'Shoulder'], elbow = pose[name + 'Elbow'];
  const wrist = short ? between(shoulder, elbow, .60) : pose[name + 'Wrist'];
  const upper = length(shoulder, elbow);
  const joint = short ? 1 : upper / (upper + length(elbow, wrist));
  const pivot = shoulder;
  const centerAt = t => short ? between(pivot, wrist, t)
    : t < joint ? between(pivot, elbow, t / joint) : between(elbow, wrist, (t - joint) / (1 - joint));
  const root = bodyVertex(side < 0 ? 0 : 1, arm.rootY / pattern.hem);
  const capLength = short ? .52 : .195;
  function section(t) {
    const center = centerAt(t);
    // Average tangents around the joint for a continuous elbow silhouette.
    const start = centerAt(Math.max(0, t - .10)), end = centerAt(Math.min(1, t + .10));
    const norm = length(start, end) || 1;
    const nx = (end.y - start.y) / norm, ny = (start.x - end.x) / norm;
    const fraction = short ? t * .32 : t;
    const taper = .145 - .056 * fraction;
    const radius = width * taper;
    return { center, nx, ny, radius };
  }
  const capEnd = section(capLength);
  function projected(t, u) {
    const { center, nx, ny, radius } = t < capLength ? capEnd : section(t);
    const arc = (u * 2 - 1) * radius;
    let x = center.x + nx * arc, y = center.y + ny * arc;
    if (t < capLength) {
      // The cap is sewn into the same source seam as the bodice. Its
      // convex outside rounds the deltoid; the inner edge tucks under it.
      const f = t / capLength, g = 1 - f;
      const outside = side < 0 ? 1 - u : u;
      const controlX = root.x + side * (.24 * outside - .09) * width;
      const controlY = root.y + (.01 + .17 * (1 - outside)) * width;
      x = g * g * root.x + 2 * g * f * controlX + f * f * x;
      y = g * g * root.y + 2 * g * f * controlY + f * f * y;
    }
    return { x, y, nx, radius };
  }
  const bands = 48;
  const ease = Array.from({ length: bands + 1 }, (_, i) => {
    const edge = projected(i / bands, side < 0 ? 0 : 1);
    return edge.nx > .72 ? outerEase(person, edge.x, edge.y, side, width) : 0;
  });
  const vertex = (u, t) => {
    const { x, y, radius } = projected(t, u);
    const i = Math.round(t * bands);
    // Smooth across adjacent scan lines to avoid tracking tiny background
    // discontinuities as sudden bumps in the sleeve silhouette.
    const extra = [1, 2, 3, 2, 1].reduce((sum, w, k) => sum + w * ease[clamp(i + k - 2, 0, bands)], 0) / 9;
    const outside = side < 0 ? 1 - u : u;
    const edge = Math.min(u * 2 * radius, (1 - u) * 2 * radius, (1 - t) * upper, t * upper);
    return { x: x + side * extra * outside * Math.min(1, t * 22), y,
      u: u * (image.width - 1), v: mix(.013, .989, t) * (image.height - 1),
      shade: 1.015 - .19 * (2 * u - 1) ** 2 - .04 * u, edge };
  };
  const cuff = short ? shoulder : elbow;
  const along = length(cuff, wrist) || 1;
  contactShadow(dst, u => vertex(u, 1), image, (wrist.x - cuff.x) / along * .021 * width,
    (wrist.y - cuff.y) / along * .021 * width);
  strip(dst, image, 16, bands, vertex);
}

/** Overlay one analyzed top on a frontal person using image-side landmarks. */
export function tryOnTop(person, garment, pose) {
  if (!validBuffer(person) || garment?.type !== 'top' || !validBuffer(garment.cutout)
    || !['none', 'short', 'long'].includes(garment.sleeves) || !pose) return null;
  const joints = ['Shoulder', 'Hip'];
  if (garment.sleeves !== 'none') joints.push('Elbow');
  if (garment.sleeves === 'long') joints.push('Wrist');
  for (const side of ['left', 'right']) {
    for (const joint of joints) {
      const point = pose[side + joint];
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)
        || Math.abs(point.x) > 3 * person.width || Math.abs(point.y) > 3 * person.height) return null;
    }
    if (joints.includes('Elbow') && length(pose[side + 'Shoulder'], pose[side + 'Elbow']) < 2) return null;
    if (joints.includes('Wrist') && length(pose[side + 'Elbow'], pose[side + 'Wrist']) < 2) return null;
  }
  const initialWidth = length(pose.leftShoulder, pose.rightShoulder);
  pose = { ...pose,
    leftShoulder: refineShoulder(person, pose.leftShoulder, -1, initialWidth),
    rightShoulder: refineShoulder(person, pose.rightShoulder, 1, initialWidth) };
  const shoulders = between(pose.leftShoulder, pose.rightShoulder, .5);
  const hips = between(pose.leftHip, pose.rightHip, .5);
  const width = length(pose.leftShoulder, pose.rightShoulder), height = length(shoulders, hips);
  const acrossX = pose.rightShoulder.x - pose.leftShoulder.x, acrossY = pose.rightShoulder.y - pose.leftShoulder.y;
  const projectedHeight = (acrossX * (hips.y - shoulders.y) - acrossY * (hips.x - shoulders.x)) / width;
  if (projectedHeight < Math.max(3, .12 * width) || acrossX < 2 || pose.rightHip.x - pose.leftHip.x < 2
    || hips.y <= shoulders.y || width < 4 || height < 4) return null;
  const image = garment.cutout, pattern = prepare(image, garment.sleeves);
  if (!pattern) return null;
  const result = { width: person.width, height: person.height, data: new Uint8ClampedArray(person.data) };
  const bodyVertex = bodice(pattern, pose, width, height);
  for (const [i, arm] of pattern.arms.entries()) {
    sleeve(result, pattern, arm, i ? 1 : -1, pose, width, garment.sleeves === 'short', bodyVertex, person);
  }
  contactShadow(result, u => bodyVertex(u, 1), image, .006 * width, Math.max(3, .031 * width));
  strip(result, image, 48, 34, torsoLight(person, bodyVertex, width));
  return result;
}
