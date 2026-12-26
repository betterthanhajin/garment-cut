import assert from 'node:assert/strict';
import test from 'node:test';
import { fitAccessory } from '../src/accessory.js';
import { inspectGarment } from '../src/garment.js';

const WHITE = [247, 245, 242, 255];
const NONE = [0, 0, 0, 0];
const RED = [179, 49, 64, 255];
const NAVY = [35, 64, 100, 255];
const GREEN = [45, 118, 87, 255];
const GOLD = [233, 175, 54, 255];
const SOLE = [220, 213, 188, 255];

function photo(draw, width = 260, height = 240) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(draw(x, y), (y * width + x) * 4);
  }
  return { data, width, height };
}

function pixel(front, u, v) {
  const offset = (Math.round(v * (front.height - 1)) * front.width
    + Math.round(u * (front.width - 1))) * 4;
  return [...front.data.subarray(offset, offset + 4)];
}

function includes(front, color) {
  return front.data.some((red, index, data) => index % 4 === 0 && red === color[0]
    && data[index + 1] === color[1] && data[index + 2] === color[2]);
}

test('fits the satchel face below an enclosed handle opening on an opaque backdrop', () => {
  const source = photo((x, y) => {
    if (x >= 50 && x <= 209 && y >= 104 && y <= 195) {
      return x >= 82 && x <= 107 && y >= 136 && y <= 161 ? GOLD : RED;
    }
    if ((x >= 75 && x <= 184 && y >= 51 && y <= 57)
      || ((x >= 75 && x <= 81 || x >= 178 && x <= 184) && y > 57 && y < 104)) return NAVY;
    return WHITE;
  });
  const result = fitAccessory(inspectGarment(source), 'bag');
  assert.ok(result);
  assert.equal(result.variant, 'satchel');
  assert.equal(result.color, '#b33140');
  assert.equal(result.trimColor, '#234064');
  assert.ok(Math.abs(result.front.width / result.front.height - 160 / 92) < 0.12);
  assert.deepEqual(pixel(result.front, 0.28, 0.52), GOLD);
  assert.deepEqual(pixel(result.front, 0.5, 0), RED);
  assert.equal(includes(result.front, WHITE), false);
  assert.equal(includes(result.front, NAVY), false);
  assert.equal('toeLeft' in result, false);
});

test('retains the curved crescent body below a long, thin handle', () => {
  const source = photo((x, y) => {
    const u = Math.abs(x - 130) / 91;
    if (u <= 1 && y >= 94 + 33 * (1 - u ** 1.7) && y <= 181 - 65 * u ** 2) {
      return x >= 134 && x <= 152 && y >= 144 && y <= 160 ? GOLD : GREEN;
    }
    const handle = Math.sqrt(((x - 130) / 82) ** 2 + ((y - 109) / 72) ** 2);
    return handle >= 0.97 && handle <= 1.045 && y <= 105 ? NAVY : NONE;
  });
  const result = fitAccessory(inspectGarment(source), 'bag');
  assert.ok(result);
  assert.equal(result.variant, 'crescent');
  assert.equal(result.color, '#2d7657');
  assert.equal(result.trimColor, '#234064');
  assert.equal(includes(result.front, NAVY), false);
  assert.equal(includes(result.front, GOLD), true);
  assert.ok(result.front.data.every((value, index) => index % 4 !== 3 || value === 255));
});

function sneaker(x, y) {
  const top = x < 115 ? 132 - (x - 40) * 0.35 : x < 168 ? 105 - (x - 115) * 0.62 : 81;
  const bottom = 170 - Math.max(0, 67 - x) * 0.27;
  if (x >= 40 && x <= 224 && y >= top && y <= bottom) {
    if (y >= bottom - 10) return SOLE;
    return x >= 145 && x <= 165 && y >= 114 && y <= 132 ? GOLD : NAVY;
  }
  const shadow = 45 * Math.exp(-(((x - 139) / 78) ** 2 + ((y - 175) / 18) ** 2));
  return [247 - shadow, 245 - shadow, 242 - shadow, 255];
}

test('keeps a left-facing sneaker unmirrored and aligns the sole along the last texture row', () => {
  const result = fitAccessory(inspectGarment(photo(sneaker)), 'shoes');
  assert.ok(result);
  assert.equal(result.variant, 'sneaker');
  assert.equal(result.toeLeft, true);
  assert.equal(result.color, '#234064');
  assert.equal(result.trimColor, '#dcd5bc');
  assert.deepEqual(pixel(result.front, 0.15, 0.96), SOLE);
  assert.deepEqual(pixel(result.front, 0.8, 0.96), SOLE);
  assert.deepEqual(pixel(result.front, 0.62, 0.52), GOLD);
  assert.deepEqual(pixel(result.front, 0.38, 0.52), NAVY);
  assert.deepEqual(pixel(result.front, 0.12, 0.01), NAVY);
});

test('detects the right-facing toe on a flat and preserves its toe accent', () => {
  const source = photo((x, y) => {
    if (x < 38 || x > 219 || y > 159) return NONE;
    const top = x < 69 ? 111 + (x - 38) * 0.3 : x < 170 ? 129 : 125 + (x - 205) ** 2 / 160;
    if (y < top) return NONE;
    if (y >= 155) return NAVY;
    return x > 178 && x < 194 ? GOLD : RED;
  });
  const result = fitAccessory(inspectGarment(source), 'shoes');
  assert.ok(result);
  assert.equal(result.variant, 'flat');
  assert.equal(result.toeLeft, false);
  assert.deepEqual(pixel(result.front, 0.8, 0.5), GOLD);
  assert.deepEqual(pixel(result.front, 0.2, 0.5), RED);
  assert.deepEqual(pixel(result.front, 0.8, 0.99), NAVY);
});

test('keeps a shoe bow that arches above some columns of the side panel', () => {
  const source = photo((x, y) => {
    if (x >= 60 && x <= 82 && y >= 89 && y <= (x < 74 ? 96 : 125)) return GOLD;
    if (x < 40 || x > 220 || y < 117 || y > 160) return NONE;
    return x < 55 && y < 124 ? NONE : RED;
  });
  const result = fitAccessory(inspectGarment(source), 'shoes');
  assert.ok(result);
  assert.deepEqual(pixel(result.front, 0.15, 0.03), GOLD);
  assert.deepEqual(pixel(result.front, 0.15, 0.82), RED);
});

test('returns a bounded texture and rejects empty or unsupported input', () => {
  assert.equal(fitAccessory(inspectGarment(photo(() => WHITE)), 'bag'), null);
  assert.equal(fitAccessory(null, 'shoes'), null);
  const source = photo((x, y) => x >= 30 && x <= 690 && y >= 60 && y <= 405 ? RED : NONE, 760, 500);
  const analysis = inspectGarment(source);
  assert.equal(fitAccessory(analysis, 'hat'), null);
  const result = fitAccessory(analysis, 'bag');
  assert.ok(result?.front.data instanceof Uint8ClampedArray);
  assert.ok(Math.max(result.front.width, result.front.height) <= 400);
  assert.equal(result.front.data.length, result.front.width * result.front.height * 4);
});

test('excludes a loose shoulder strap draped along the side without shifting the front clasp', () => {
  const source = photo((x, y) => {
    if (x >= 78 && x <= 225 && y >= 75 && y <= 178) {
      return x >= 144 && x <= 159 && y >= 117 && y <= 134 ? GOLD : RED;
    }
    if (x >= 29 && x < 78 && y >= 135 - (x - 29) * 0.57 && y < 163 - (x - 29) * 0.57) return NAVY;
    if (x >= 26 && x <= 30 && y >= 91 && y < 163) return NAVY;
    return NONE;
  });
  const result = fitAccessory(inspectGarment(source), 'bag');
  assert.ok(result);
  assert.equal(includes(result.front, NAVY), false);
  assert.deepEqual(pixel(result.front, .50, .50), GOLD);
  assert.deepEqual(pixel(result.front, .035, .65), RED);
});
