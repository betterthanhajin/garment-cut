import assert from 'node:assert/strict';
import test from 'node:test';
import { fitAccessory } from '../src/accessory.js';
import { inspectGarment } from '../src/garment.js';
import { inspectShoe } from '../src/shoe-profile.js';

function photo(draw, width = 280, height = 220) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(draw(x, y), (y * width + x) * 4);
  }
  return { data, width, height };
}

function upper(x) {
  if (x < 86) return 73 + (x - 35) * 0.27;
  if (x < 117) return 87 - (x - 86) * 0.55;
  return Math.min(121, 70 + (x - 117) * 0.51);
}

function silhouette(x, y) {
  const bottom = 161 - Math.max(0, x - 215) * 0.25;
  return x >= 35 && x <= 232 && y >= upper(x) && y <= bottom;
}

function masked(analysis, x, y) {
  return analysis?.mask[y * analysis.image.width + x] === 3;
}

test('recovers the pale upper above a contrasting outsole on an almost white backdrop', () => {
  const image = photo((x, y) => {
    if (!silhouette(x, y)) {
      const shadow = 7 * Math.exp(-(((x - 145) / 70) ** 2 + ((y - 164) / 15) ** 2));
      return [248 - shadow, 247 - shadow, 246 - shadow, 255];
    }
    if (y >= 152 && y <= 156) return [174, 172, 171, 255];
    if (y >= 142) return [244, 241, 235, 255];
    return [241, 240, 241, 255];
  });
  const result = inspectShoe(image);
  assert.ok(masked(result, 110, 111));
  assert.ok(masked(result, 155, 151));
  assert.equal(masked(result, 150, 181), false);
  assert.equal(masked(result, 140, 51), false);
  const fit = fitAccessory(result, 'shoes');
  assert.equal(fit?.toeLeft, false);
  assert.equal(fit?.variant, 'sneaker');
});

test('follows a mirrored bright upper on a softly lit neutral backdrop', () => {
  const image = photo((x, y) => {
    if (!silhouette(275 - x, y)) {
      const light = 228 + x * 0.018 + 7 * ((y - 96) / 125) ** 2;
      return [light, light + 1, light + 2, 255];
    }
    return y > 143 ? [238, 238, 238, 255] : [236, 237, 237, 255];
  });
  const result = inspectShoe(image);
  assert.ok(masked(result, 117, 127));
  assert.ok(masked(result, 110, 155));
  assert.equal(masked(result, 230, 51), false);
  assert.equal(fitAccessory(result, 'shoes')?.toeLeft, true);
});

test('cuts a broad contact shadow while keeping the pale toe and outsole', () => {
  const image = photo((x, y) => {
    if (silhouette(x, y)) return y >= 150 ? [223, 225, 226, 255] : [239, 239, 240, 255];
    const shadow = 72 * Math.exp(-(((x - 209) / 45) ** 2 + ((y - 169) / 9) ** 2));
    const tone = 246 - shadow;
    return [tone, tone, tone, 255];
  });
  const result = inspectShoe(image);
  assert.ok(masked(result, 200, 155));
  assert.equal(masked(result, 203, 172), false);
});

test('leaves ordinary colored and cutout shoes on the usual mask', () => {
  for (const backdrop of [[247, 245, 243, 255], [0, 0, 0, 0]]) {
    const image = photo((x, y) => silhouette(x, y) ? [36, 63, 113, 255] : backdrop);
    const expected = inspectGarment(image);
    assert.ok(expected);
    assert.deepEqual(inspectShoe(image)?.mask, expected.mask);
  }
});

test('rejects empty pale photos and noisy backdrop-only photos', () => {
  assert.equal(inspectShoe(null), null);
  assert.equal(inspectShoe(photo(() => [245, 245, 245, 255])), null);
  const noisy = photo((x, y) => {
    const value = 230 + x * 0.03 + ((x * 181 + y * 199 + x * y * 7) % 19 - 9);
    return [value, value, value, 255];
  });
  assert.equal(inspectShoe(noisy), null);
});
