import assert from 'node:assert/strict';
import test from 'node:test';
import { fitGarment, inspectGarment } from '../src/garment.js';

const WHITE = [249, 248, 246, 255];
const NAVY = [37, 58, 103, 255];
const GOLD = [249, 199, 54, 255];
const RED = [148, 52, 83, 255];
const GREEN = [45, 118, 87, 255];
const MINT = [172, 225, 184, 255];

function image(draw, width = 250, height = 250) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(draw(x, y), (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

function colorAt(front, x, y) {
  const offset = (Math.round(y * (front.height - 1)) * front.width
    + Math.round(x * (front.width - 1))) * 4;
  return [...front.data.subarray(offset, offset + 4)];
}

function shirt(x, y) {
  const dx = Math.abs(x - 133);
  const hasBody = y >= 35 && y <= 175 && dx <= 42 + Math.max(0, (75 - y) / 10);
  const neckline = y < 47 && dx < 16 - (y - 35);
  const hasSleeve = y >= 45 + (dx - 40) * 0.22 && y < 85 - (dx - 40) * 0.2 && dx > 40 && dx < 76;
  if (!hasSleeve && (!hasBody || neckline)) return WHITE;
  if (y >= 165 || (y >= 83 && y <= 104 && dx <= 16)) return GOLD;
  return NAVY;
}

test('crops a T-shirt on white, keeping the torso graphic and hem', () => {
  const analysis = inspectGarment(image(shirt));
  assert.equal(analysis?.kind, 'top');
  const { front, color, hasSleeves, longSleeves } = fitGarment(analysis);
  assert.equal(color, '#253a67');
  assert.equal(hasSleeves, true);
  assert.equal(longSleeves, false);
  assert.ok(front.width / front.height > 0.53 && front.width / front.height < 0.75);
  assert.deepEqual(colorAt(front, 0.5, 0.4), GOLD);
  assert.deepEqual(colorAt(front, 0.5, 0.92), NAVY);
  assert.deepEqual(colorAt(front, 0.5, 0.985), GOLD);
  assert.deepEqual(colorAt(front, 0.5, 0.01), NAVY);
  assert.deepEqual(colorAt(front, 0.02, 0.45), NAVY);
  assert.ok(front.data.every((value, index) => index % 4 !== 3 || value === 255));
});

test('fits a dress from a transparent PNG and preserves the waist and flared hem', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 117);
    const width = y < 113 ? 42 - (y - 24) * 0.16 : 28 + (y - 113) * 0.47;
    if (y < 24 || y > 224 || dx > width || (y < 39 && dx < 16)) return [0, 0, 0, 0];
    if (y < 106) return RED;
    if (y <= 120 || y >= 214) return GOLD;
    return GREEN;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'dress');
  const { front, hemColor, shape, hasSleeves } = fitGarment(analysis, 'dress');
  assert.equal(hasSleeves, false);
  assert.equal(hemColor, '#2d7657');
  assert.ok(shape.sourceWaistY > 0.38 && shape.sourceWaistY < 0.52);
  assert.ok(Math.abs(shape.waistY - 0.4) < 0.02);
  assert.ok(shape.hemWidthRatio > 1.7);
  assert.deepEqual(colorAt(front, 0.5, 0.4), GOLD);
  assert.deepEqual(colorAt(front, 0.5, 0.78), GREEN);
  assert.deepEqual(colorAt(front, 0.06, 0.975), GOLD);
});

test('isolates a patterned skirt on a tinted, gradually lit backdrop', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 158);
    if (y >= 59 && y <= 166 && dx <= 32 + (y - 59) * 0.43) {
      return y <= 66 ? RED : (Math.floor(x / 8) % 3 === 0 ? MINT : GREEN);
    }
    if (x >= 20 && x <= 25 && y >= 35 && y <= 40) return NAVY;
    return [216 + x * 0.08, 179 + y * 0.1, 161 + x * 0.03 + y * 0.04, 255];
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'skirt');
  const { front, shape } = fitGarment(analysis);
  assert.deepEqual(colorAt(front, 0.5, 0.035), RED);
  assert.equal(shape.waistY, 0);
  assert.ok(shape.hemWidthRatio > 1.8);
  const hemColors = new Set(Array.from({ length: 50 }, (_, index) => colorAt(front, index / 50, 0.95).join(',')));
  assert.ok(hemColors.has(MINT.join(',')));
  assert.ok(hemColors.has(GREEN.join(',')));
  assert.ok(hemColors.size >= 2 && hemColors.size <= 3);
});

test('finds long sleeves separately from the bodice and supports manual kind selection', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 118);
    const hasBody = y >= 40 && y <= 171 && dx <= 48;
    const hasSleeve = y >= 44 + (dx - 43) * 0.27 && y <= 165 && dx >= 42 + Math.max(0, (y - 72) * 0.37) && dx <= 93;
    return hasBody ? RED : hasSleeve ? NAVY : WHITE;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'top');
  const fit = fitGarment(analysis);
  assert.equal(fit.longSleeves, true);
  assert.equal(fit.sleeveColor, '#253a67');
  assert.deepEqual(colorAt(fit.front, 0.02, 0.8), RED);
  const override = fitGarment(analysis, 'skirt');
  assert.equal(override.kind, 'skirt');
  assert.equal(override.hasSleeves, false);
  assert.equal(fitGarment(analysis, 'unknown'), null);
});

test('recognizes a skirt whose curved waistband starts at opposite corners', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    const waistband = 57 - dx * 0.31;
    const halfWidth = 33 + Math.max(0, (y - 58) * 0.54);
    return y >= waistband && y <= 164 && dx <= halfWidth ? GREEN : WHITE;
  });
  assert.equal(inspectGarment(photo)?.kind, 'skirt');
});

test('recognizes a gently flared skirt without a waist pinch', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 122);
    if (y < 62 - dx / 22 || y > 175 || dx > 48 + Math.max(0, (y - 62) * 0.21)) return WHITE;
    return y < 70 ? RED : GREEN;
  });
  assert.equal(inspectGarment(photo)?.kind, 'skirt');
});

test('recognizes a short dress with puff sleeves and a fitted waist', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (y < 55 || y > 172 || (y < 65 && dx < 14)) return WHITE;
    const halfWidth = y < 86 ? 59 : 24 + (y - 86) * 0.75;
    return dx <= halfWidth ? RED : WHITE;
  });
  assert.equal(inspectGarment(photo)?.kind, 'dress');
});

test('fits a thin-strapped dress without stretching its straps over the bodice', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (y < 24 || y > 177) return WHITE;
    if (y < 52) return dx >= 19 && dx <= 22 ? GOLD : WHITE;
    const halfWidth = y < 90 ? 22 + (y - 52) * 0.05 : 24 + (y - 90) * 0.48;
    return dx <= halfWidth ? RED : WHITE;
  });
  const fit = fitGarment(inspectGarment(photo));
  assert.equal(fit?.kind, 'dress');
  assert.equal(fit.hasSleeves, false);
  assert.equal(fit.strapColor, '#f9c736');
  assert.deepEqual(colorAt(fit.front, 0.5, 0.01), RED);
  assert.equal(fit.sleeve, null);
});

test('keeps puff sleeves out of a scooped neckline and omits a narrow drooping hem', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (y < 35 || y > 209) return WHITE;
    if (y < 51) return dx > 20 && dx < 57 ? GOLD : WHITE;
    if (y <= 68 && dx < 57) return dx < 29 ? RED : GOLD;
    if (y > 201) return dx < 19 ? MINT : WHITE;
    return dx <= 26 + Math.max(0, y - 105) * .56 ? RED : WHITE;
  });
  const fit = fitGarment(inspectGarment(photo), 'dress');
  assert.equal(fit.hasSleeves, true);
  assert.equal(fit.strapColor, undefined);
  assert.deepEqual(colorAt(fit.front, 0.5, 0.02), RED);
  assert.deepEqual(colorAt(fit.front, 0.5, 0.98), RED);
});

test('keeps the sleeve artwork separate from the opaque torso texture', () => {
  const photo = image((x, y) => {
    const base = shirt(x, y);
    if (base === NAVY && Math.abs(x - 133) > 48 && y < 85) return y > 70 ? MINT : RED;
    return base;
  });
  const { front, sleeve } = fitGarment(inspectGarment(photo));
  assert.ok(sleeve.width > 8 && sleeve.height > 8);
  assert.deepEqual(colorAt(front, 0.5, 0.23), NAVY);
  assert.deepEqual(colorAt(sleeve, 0.5, 0.83), MINT);
  assert.ok(sleeve.data.every((value, index) => index % 4 !== 3 || value === 255));
});

test('excludes the soft grounding shadow around an opaque shirt', () => {
  const photo = image((x, y) => {
    const pixel = shirt(x, y);
    if (pixel !== WHITE) return pixel;
    const shadow = 50 * Math.exp(-(((x - 156) / 50) ** 2 + ((y - 167) / 32) ** 2));
    return [249 - shadow, 248 - shadow, 246 - shadow, 255];
  });
  const fit = fitGarment(inspectGarment(photo));
  assert.equal(fit?.kind, 'top');
  assert.deepEqual(colorAt(fit.front, 0.5, 0.985), GOLD);
  assert.deepEqual(colorAt(fit.front, 0.95, 0.75), NAVY);
});

test('keeps the edges of a light garment visible against a similar background', () => {
  const fabric = [231, 229, 228, 255];
  const photo = image((x, y) => shirt(x, y) === NAVY ? fabric : shirt(x, y));
  const fit = fitGarment(inspectGarment(photo));
  assert.equal(fit?.kind, 'top');
  assert.equal(fit.color, '#e7e5e4');
  assert.deepEqual(colorAt(fit.front, 0.9, 0.7), fabric);
});

test('keeps the full width of a top with a wide, contrasting hem', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (y < 35 || y > 156 || dx > 70 || (y < 45 && dx < 8)) return WHITE;
    if (y < 69 && dx > 37) return NAVY;
    if (y >= 143) return dx <= 62 ? (dx >= 51 ? GOLD : RED) : WHITE;
    return dx <= 38 ? RED : WHITE;
  });
  const fit = fitGarment(inspectGarment(photo), 'top');
  assert.deepEqual(colorAt(fit.front, 0.04, 0.96), GOLD);
  assert.deepEqual(colorAt(fit.front, 0.96, 0.96), GOLD);
});

test('rejects empty photos and malformed image data', () => {
  assert.equal(inspectGarment(image(() => WHITE)), null);
  assert.equal(inspectGarment(image(() => [5, 6, 1, 0])), null);
  assert.equal(inspectGarment(image((x, y) => [185 + x * 0.15, 180 + y * 0.2, 200, 255])), null);
  assert.equal(inspectGarment({ data: new Uint8ClampedArray(6), width: 12, height: 12 }), null);
  assert.equal(inspectGarment(), null);
  assert.equal(fitGarment(null, 'top'), null);
});

test('separates a light garment from a gently curved and textured backdrop', () => {
  const cloth = [239, 229, 204, 255];
  const photo = image((x, y) => {
    if (shirt(x, y) !== WHITE) return cloth;
    const falloff = (x / 250) * 17 + 46 * ((y - 70) / 180) ** 2;
    const grain = ((x * 13 + y * 17) % 11 - 5) * 0.8;
    return [250 - falloff + grain, 247 - falloff + grain, 238 - falloff + grain, 255];
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'top');
  assert.equal(analysis.mask[112 * photo.width + 92], 3);
  assert.notEqual(analysis.mask[184 * photo.width + 135], 3);
  assert.deepEqual(colorAt(fitGarment(analysis).front, 0.5, 0.6), cloth);
});

test('keeps a printed dress while removing differently colored decoration touching its hem', () => {
  const fabric = [202, 27, 55, 255];
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (x >= 203 && y >= 195 && y <= 232) return [219, 129, 157, 255];
    const halfWidth = y <= 112 ? 38 - (y - 33) * 0.15 : 26 + (y - 112) * 0.67;
    if (y < 33 || y > 210 || dx > halfWidth || (y < 51 && dx < 18)) return WHITE;
    return dx < 12 && y >= 162 && y <= 181 ? WHITE : fabric;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'dress');
  assert.ok(analysis.right < 207);
  assert.equal(analysis.bottom, 210);
  assert.equal(analysis.mask[170 * photo.width + 125], 3);
  assert.deepEqual(colorAt(fitGarment(analysis).front, 0.5, 0.73), WHITE);
});

test('excludes a wide soft shadow with a muted color cast', () => {
  const photo = image((x, y) => {
    const pixel = shirt(x, y);
    if (pixel !== WHITE) return pixel;
    const shadow = Math.exp(-(((x - 148) / 60) ** 2 + ((y - 171) / 30) ** 2));
    return [249 - shadow * 35, 248 - shadow * 66, 246 - shadow * 60, 255];
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'top');
  assert.ok(analysis.bottom <= 177);
  assert.notEqual(analysis.mask[184 * photo.width + 149], 3);
  assert.deepEqual(colorAt(fitGarment(analysis).front, 0.8, 0.96), GOLD);
});

test('keeps thin pale stripes connected to the rest of the fabric', () => {
  const pale = [247, 246, 243, 255];
  const photo = image((x, y) => {
    if (shirt(x, y) === WHITE) return WHITE;
    return y % 4 === 0 ? pale : NAVY;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'top');
  assert.equal(analysis.top, 35);
  assert.equal(analysis.mask[88 * photo.width + 133], 3);
  const { front, hasSleeves } = fitGarment(analysis);
  assert.equal(hasSleeves, true);
  assert.ok(front.data.some((value, index) => index % 4 === 0 && value === pale[0]));
});

test('retains a pale narrow collar with a softly antialiased edge', () => {
  const trim = [227, 225, 221, 255];
  const photo = image((x, y) => {
    const base = shirt(x, y);
    const dx = Math.abs(x - 133);
    if (dx > 30 || y > 73) return base;
    const scoop = 46 + Math.round(13 * (1 - (dx / 30) ** 2));
    const edge = y - scoop;
    if (edge < 0) return WHITE;
    if (edge === 0) return [245, 244, 241, 255];
    if (edge === 1) return [240, 238, 234, 255];
    if (edge === 2) return [234, 232, 228, 255];
    if (edge <= 6) return trim;
    return base;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'top');
  assert.equal(analysis.mask[63 * photo.width + 133], 3);
  const fit = fitGarment(analysis);
  assert.equal(fit.hasSleeves, true);
  assert.ok(fit.front.data.some((value, index) => index % 4 === 0 && value === trim[0]));
});

test('tracks a tilted torso so an edge graphic is not cropped off', () => {
  const photo = image((x, y) => {
    const dx = x - 97 - Math.round((y - 38) * 0.29);
    const hasBody = y >= 38 && y <= 184 && Math.abs(dx) <= 39;
    if (hasBody && Math.abs(dx) > 29 && y >= 100 && y <= 177) return GOLD;
    const hasSleeve = y >= 48 && y <= 76 && Math.abs(dx) <= 66;
    return hasBody ? RED : hasSleeve ? NAVY : WHITE;
  });
  const fit = fitGarment(inspectGarment(photo), 'top');
  assert.equal(fit?.hasSleeves, true);
  assert.deepEqual(colorAt(fit.front, 0.08, 0.49), GOLD);
  assert.deepEqual(colorAt(fit.front, 0.92, 0.49), GOLD);
  assert.deepEqual(colorAt(fit.front, 0.08, 0.92), GOLD);
  assert.deepEqual(colorAt(fit.front, 0.92, 0.92), GOLD);
  assert.deepEqual(colorAt(fit.sleeve, 0.5, 0.5), NAVY);
});

test('preserves contrasting sleeves and a full-width hem that reach the photo frame', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (y < 35) return WHITE;
    if (y >= 53 && y <= 86 && dx > 50) return NAVY;
    if (dx > 50) return WHITE;
    return y >= 228 ? GOLD : RED;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis?.kind, 'top');
  assert.equal(analysis.left, 0);
  assert.equal(analysis.right, 249);
  assert.equal(analysis.bottom, 249);
  const fit = fitGarment(analysis);
  assert.equal(fit.sleeveColor, '#253a67');
  assert.deepEqual(colorAt(fit.front, 0.5, 0.99), GOLD);
});

test('fits a rounded hood above a zipped body without printing the hood or sleeves on the chest', () => {
  const shell = [65, 63, 60, 255];
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (y < 28 || y > 220) return WHITE;
    if (y < 84) return dx <= 32 * Math.sqrt(1 - ((y - 66) / 38) ** 2) ? NAVY : WHITE;
    const outline = 34 + 54 * Math.sin(Math.min(1, (y - 84) / 88) * Math.PI / 2)
      - Math.max(0, y - 201) * 0.58;
    if (dx > outline || (y > 216 && dx < 57)) return WHITE;
    if (dx > 45 + Math.max(0, (y - 128) * 0.14)) return RED;
    if (dx <= 2) return GOLD;
    return shell;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis.kind, 'top');
  const fit = fitGarment(analysis);
  assert.equal(fit.longSleeves, true);
  assert.equal(fit.shape.profile, 'hooded');
  assert.equal(fit.color, '#413f3c');
  for (const y of [0.05, 0.25, 0.73, 0.95]) {
    assert.deepEqual(colorAt(fit.front, 0.5, y), GOLD);
    assert.deepEqual(colorAt(fit.front, 0.13, y), shell);
    assert.deepEqual(colorAt(fit.front, 0.87, y), shell);
  }
  assert.deepEqual(colorAt(fit.sleeve, 0.25, 0.74), RED);
});

test('keeps two front motifs and one row of buttons between long sleeves touching a cardigan', () => {
  const photo = image((x, y) => {
    const dx = Math.abs(x - 125);
    if (y < 32 || y > 212 || dx > Math.min(91, 29 + (y - 32) * 1.45, 54 + (y - 32) * 0.25)) return WHITE;
    if (dx <= 57 && y <= 192) {
      if (dx <= 2 && y % 31 < 7) return GOLD;
      return dx >= 23 && dx <= 38 && y >= 56 && y < 183 ? MINT : RED;
    }
    if (dx <= 57 + Math.max(0, (y - 192) * 0.52)) return WHITE;
    return y < 170 ? (x < 125 ? NAVY : GOLD) : GREEN;
  });
  const analysis = inspectGarment(photo);
  assert.equal(analysis.kind, 'top');
  const fit = fitGarment(analysis);
  assert.ok(fit.hasSleeves && fit.longSleeves);
  assert.equal(fit.shape.profile, 'sweater');
  for (const x of [0.2, 0.8]) assert.deepEqual(colorAt(fit.front, x, 0.54), MINT);
  for (const x of [0.02, 0.98]) assert.deepEqual(colorAt(fit.front, x, 0.98), RED);
  assert.deepEqual(colorAt(fit.front, 0.5, 0.98), GOLD);
  assert.ok(fit.front.data.some((v, i) => i % 4 === 0 && v === GOLD[0] && fit.front.data[i+1] === GOLD[1]));
  assert.deepEqual(colorAt(fit.sleeve, 0.25, 0.44), NAVY);
  assert.deepEqual(colorAt(fit.sleeve, 0.75, 0.44), GOLD);
  assert.deepEqual(colorAt(fit.sleeve, 0.25, 0.92), GREEN);
});

const paleKnit = [219, 217, 211, 255];
function knitPhoto(joined) {
  return image((x, y) => {
    const dx = Math.abs(x - 125);
    const level = 239 - Math.round(y / 23);
    const background = [level, level, level, 255];
    if (y > 192 && dx < 58 + (y - 192) * 0.3) return background;
    const edge = Math.min(y - 28, 223 - y, Math.min(88, 22 + y - 28, 64 + y * 0.12) - dx);
    if (edge < 0) return background;
    if (edge < 7) return paleKnit.map((value, i) => value + (background[i] - value) * (1 - edge / 7));
    if (joined && dx < 12 && y >= 68 && y < 74) return NAVY;
    if (dx > 6 && y > 37 && y < 123 - dx * 0.5) return NAVY;
    if (dx <= 58) return dx < 3 && y % 30 < 5 ? GOLD : paleKnit;
    return y > 144 && y < 211 ? RED : paleKnit;
  });
}

test('recovers pale knit between matching dark shoulder panels and cuffs', () => {
  const analysis = inspectGarment(knitPhoto(false));
  assert.ok(analysis.left < 55 && analysis.right > 195 && analysis.bottom > 215);
  const fit = fitGarment(analysis);
  assert.equal(fit.kind, 'top');
  assert.equal(fit.longSleeves, true);
  assert.equal(fit.color, '#dbd9d3');
  assert.deepEqual(colorAt(fit.front, 0.25, 0.25), NAVY);
  assert.deepEqual(colorAt(fit.front, 0.75, 0.25), NAVY);
  assert.deepEqual(colorAt(fit.front, 0.5, 0.8), paleKnit);
  assert.deepEqual(colorAt(fit.sleeve, 0.25, 0.8), RED);
});

test('keeps cuffs when both dark shoulders meet but a light body blends into a soft shadow', () => {
  const fit = fitGarment(inspectGarment(knitPhoto(true)));
  assert.equal(fit.shape.profile, 'sweater');
  assert.deepEqual(colorAt(fit.front, 0.28, 0.74), paleKnit);
  assert.deepEqual(colorAt(fit.sleeve, 0.75, 0.84), RED);
});

test('a tulip skirt with a flat waistband and a narrow hem has no hood or cuffs', () => {
  const profile = [[0,35],[.29,36],[.37,55],[.51,94],[.83,91],[.94,76],[1,64]];
  const photo = image((x, y) => {
    const v = (y - 34) / 199;
    if (v < 0 || v > 1) return WHITE;
    const i = profile.findIndex(([end]) => end >= v && end > 0);
    const [from, start] = profile[i - 1], [to, end] = profile[i];
    const radius = start + (end - start) * (v - from) / (to - from);
    return Math.abs(x - 150) <= radius ? NAVY : WHITE;
  }, 300, 300);
  const fit = fitGarment(inspectGarment(photo));
  assert.equal(fit.kind, 'skirt');
  assert.equal(fit.hasSleeves, false);
});

test('accessory photos skip the clothing-only second pass', () => {
  const accessory = inspectGarment(knitPhoto(false), { detectTops: false });
  assert.ok(accessory.right < 125 || accessory.left > 125);
  assert.ok(!accessory.panels);
});
