import assert from 'node:assert/strict';
import test from 'node:test';
import { tryOnTop } from '../src/try-on.js';

function pixels(width, height, colorAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(colorAt(x, y), 4 * (y * width + x));
  }
  return { width, height, data };
}

const blank = [0, 0, 0, 0], skin = [203, 147, 109, 255];
const red = [201, 27, 38, 255], blue = [24, 31, 198, 255], green = [15, 149, 20, 255];
const person = pixels(200, 180, () => skin);
const jacket = {
  type: 'top', sleeves: 'long', sleeveLayout: 'paired',
  cutout: pixels(100, 110, (x, y) => {
    if (y < 16 && Math.abs(x - 49.5) > 13 + 1.4 * y) return blank;
    if (x >= 18 && x < 82 && y < 96) return red;
    if (y < 16) return blank;
    if (x < 18 && x >= Math.max(1, 17 - (y - 16) / 2)) return blue;
    if (x >= 82 && x <= Math.min(98, 82 + (y - 16) / 2)) return green;
    return blank;
  }),
};
const pose = {
  leftShoulder: { x: 70, y: 47 }, rightShoulder: { x: 130, y: 47 },
  leftElbow: { x: 45, y: 74 }, rightElbow: { x: 152, y: 77 },
  leftWrist: { x: 14, y: 66 }, rightWrist: { x: 172, y: 106 },
  leftHip: { x: 73, y: 128 }, rightHip: { x: 127, y: 128 },
};
function pixel(image, x, y) {
  const i = (y * image.width + x) * 4;
  return [...image.data.slice(i, i + 4)];
}

test('bends each photo-side sleeve through the elbow and preserves hands, neck and background', () => {
  const original = person.data.slice();
  const result = tryOnTop(person, jacket, pose);
  assert.ok(result);
  assert.equal(result.width, person.width);
  assert.equal(result.height, person.height);
  assert.deepEqual(person.data, original);
  assert.notEqual(result.data, person.data);
  for (const [x, y] of [[100, 66], [102, 105]]) assert.ok(pixel(result, x, y)[1] < 60);
  assert.ok(pixel(result, 30, 70)[2] > 150);
  assert.ok(pixel(result, 164, 95)[1] > 110 && pixel(result, 164, 95)[0] < 40);
  for (const [x, y] of [[6, 65], [100, 32], [32, 103], [98, 160]]) {
    assert.deepEqual(pixel(result, x, y), skin);
  }
});

test('sleeveless tops need only shoulders and hips and preserve holes in the fabric', () => {
  const tank = { type: 'top', sleeves: 'none', cutout: pixels(60, 74,
    (x, y) => (Math.abs(x - 30) < 9 && (y < 14 || y > 30 && y < 46)) ? blank : red) };
  const { leftShoulder, rightShoulder, leftHip, rightHip } = pose;
  const result = tryOnTop(person, tank, { leftShoulder, rightShoulder, leftHip, rightHip });
  assert.ok(result);
  assert.deepEqual(pixel(result, 99, 44), skin);
  assert.deepEqual(pixel(result, 40, 76), skin);
  assert.ok([...Array(70)].some((_, i) => pixel(result, 100, i + 52)[1] < 50));
  assert.ok([...Array(28)].some((_, i) => pixel(result, 100, i + 71)[1] === skin[1]));
});

test('rejects invalid buffers, unsupported garments and unusable landmarks', () => {
  assert.equal(tryOnTop({}, jacket, pose), null);
  assert.equal(tryOnTop(person, { ...jacket, type: 'skirt' }, pose), null);
  assert.equal(tryOnTop(person, jacket, { ...pose, rightShoulder: pose.leftShoulder }), null);
  assert.equal(tryOnTop(person, jacket, { ...pose, leftElbow: { x: NaN, y: 10 } }), null);
  assert.equal(tryOnTop(person, jacket, { ...pose, leftWrist: null }), null);
  assert.equal(tryOnTop(person, { ...jacket, cutout: pixels(20, 20, () => blank) }, pose), null);
});

test('the shoulder cap meets the chest above the anatomical shoulder', () => {
  const result = tryOnTop(person, jacket, pose);
  const atShoulder = pixel(result, 75, 45);
  assert.ok(atShoulder[1] < 70, 'fabric should cover the top of the original shirt');
});

test('covers the visible outer arm on a plain backdrop when a wrist landmark drifts inward', () => {
  const plain = [180, 195, 207, 255];
  const portrait = pixels(200, 180, (x, y) =>
    x >= 55 && x < 145 && y > 45 && y < 150 ? skin : plain);
  const upright = { ...pose, leftElbow: { x: 68, y: 85 }, rightElbow: { x: 133, y: 85 },
    leftWrist: { x: 67, y: 130 }, rightWrist: { x: 133, y: 130 } };
  const result = tryOnTop(portrait, jacket, upright);
  assert.ok(pixel(result, 56, 110)[2] > 145, 'the exposed edge should be inside the sleeve');
  assert.deepEqual(pixel(result, 48, 110), plain);
});

test('moves cuffs from the outside ends of outstretched flat-lay sleeves to the wrists', () => {
  const cuff = [243, 189, 20, 255];
  const spread = { type: 'top', sleeves: 'long', cutout: pixels(160, 82, (x, y) => {
    if (x >= 53 && x < 107) return red;
    if (y < 7 || y > 26) return blank;
    return x < 11 || x >= 149 ? cuff : blue;
  }) };
  const result = tryOnTop(person, spread, pose);
  assert.ok(pixel(result, 17, 67)[0] > 190 && pixel(result, 17, 67)[1] > 140);
  assert.ok(pixel(result, 44, 73)[2] > 130);
});

test('aligns a low shoulder estimate to a nearby visible shoulder on a plain background', () => {
  const portrait = pixels(200, 180, (x, y) => x >= 68 && x <= 132 && y >= 48 && y < 150
    ? skin : [177, 192, 207, 255]);
  const low = { ...pose, leftShoulder: { x: 70, y: 62 }, rightShoulder: { x: 130, y: 60 } };
  const result = tryOnTop(portrait, jacket, low);
  assert.ok(pixel(result, 78, 49)[1] < 65);
});

test('grounds the hem with a short contact shadow on an opaque portrait', () => {
  const result = tryOnTop(person, jacket, pose);
  let hem = 0;
  for (let y = 60; y < result.height; y++) if (pixel(result, 100, y)[1] < 85) hem = y;
  assert.ok(hem > 60);
  assert.ok(pixel(result, 100, hem + 1)[0] < skin[0] - 2);
  assert.deepEqual(pixel(result, 100, hem + 7), skin);
});

test('short sleeves follow the upper arm, leave the forearm clear and do not require wrists', () => {
  const { leftWrist, rightWrist, ...upperPose } = pose;
  const result = tryOnTop(person, { ...jacket, sleeves: 'short' }, upperPose);
  assert.ok(pixel(result, 58, 60)[2] > 100 && pixel(result, 58, 60)[0] < 80);
  assert.deepEqual(pixel(result, 42, 73), skin);
});

test('suppresses a pale segmentation fringe at the outer edge of dark sleeves', () => {
  const cutout = pixels(100, 110, (x, y) => {
    const fabric = pixel(jacket.cutout, x, y);
    const outer = Math.max(1, Math.ceil(17 - (y - 16) / 2));
    return y > 20 && x >= outer && x < outer + 2 && fabric[2] === blue[2]
      ? [218, 222, 226, 255] : fabric;
  });
  const result = tryOnTop(person, { ...jacket, cutout }, pose);
  let halo = 0;
  for (let y = 45; y < 84; y++) {
    for (let x = 14; x < 65; x++) {
      const [r, g, b] = pixel(result, x, y);
      if (r > 155 && g > 155 && b > 155 && Math.abs(r - b) < 16) halo++;
    }
  }
  assert.ok(halo <= 2, 'neutral backing should be removed from the edge');
});

test('picks up broad local portrait illumination through an otherwise uniform torso', () => {
  const neutral = pixels(200, 180, () => [189, 189, 189, 255]);
  const shaded = pixels(200, 180, (x, y) => {
    const light = 189 - Math.round(44 * Math.exp(-((x - 90) ** 2 + (y - 79) ** 2) / 48));
    return [light, light, light, 255];
  });
  const reference = tryOnTop(neutral, jacket, pose), lit = tryOnTop(shaded, jacket, pose);
  assert.ok(pixel(lit, 90, 79)[0] + 3 < pixel(reference, 90, 79)[0]);
  assert.ok(Math.abs(pixel(lit, 109, 80)[0] - pixel(reference, 109, 80)[0]) < 4);
});

test('preserves material opacity where mesh triangles meet over a transparent portrait', () => {
  const portrait = pixels(201, 180, () => blank);
  const thin = { type: 'top', sleeves: 'none', cutout: pixels(60, 77, () => [163, 40, 38, 155]) };
  const result = tryOnTop(portrait, thin, pose);
  let highestAlpha = 0;
  for (let i = 3; i < result.data.length; i += 4) highestAlpha = Math.max(highestAlpha, result.data[i]);
  assert.equal(highestAlpha, 155);
});

test('rejects a zero-area torso even when the diagonal joints have distinct coordinates', () => {
  const line = { ...pose, leftShoulder: { x: 40, y: 40 }, rightShoulder: { x: 70, y: 70 },
    leftHip: { x: 75, y: 75 }, rightHip: { x: 95, y: 95 } };
  assert.ok(tryOnTop(person, jacket, line) === null);
});
