import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGarment, analyzeAccessory } from 'garment-cut';

const red = [203, 20, 42, 255];
const blue = [26, 49, 130, 255];
const green = [31, 128, 84, 255];
const empty = [201, 202, 203, 0];

function picture(draw, width = 200, height = 200) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(draw(x, y) ?? empty, (y * width + x) * 4);
  }
  return { width, height, data };
}

function at({ data, width }, x, y) {
  const i = 4 * (y * width + x);
  return Array.from(data.subarray(i, i + 4));
}

function shirt(x, y) {
  if (y < 20 || y >= 180) return;
  if (x >= 60 && x < 140) return y < 30 && x === 100 ? [203, 20, 42, 170] : red;
  if (y < 77 && x >= 20 && x < 180) return blue;
}

test('returns a transparent source crop, an opaque front and a representative short sleeve', () => {
  const original = picture(shirt);
  const copy = structuredClone(original);
  const item = analyzeGarment(original);
  assert.equal(item.type, 'top');
  assert.equal(item.color, '#cb142a');
  assert.equal(item.sleeves, 'short');
  assert.equal(item.hooded, false);
  assert.equal(item.sleeveLayout, 'single');
  assert.equal(item.leftArm, null);
  assert.equal(item.rightArm, null);
  assert.ok(item.sleeve.width > 0);
  assert.deepEqual(item.bounds, { x: 20, y: 20, width: 160, height: 160 });
  assert.equal(item.cutout.width, 160);
  assert.equal(item.cutout.height, 160);
  assert.deepEqual(at(item.cutout, 0, 0), blue);
  assert.deepEqual(at(item.cutout, 80, 0), [203, 20, 42, 170]);
  assert.deepEqual(at(item.cutout, 1, 159), [0, 0, 0, 0]);
  assert.ok(item.front.data.every((v, i) => i % 4 !== 3 || v === 255));
  assert.deepEqual(structuredClone(item), item);
  assert.ok(!('image' in item));
  item.cutout.data.fill(0);
  assert.deepEqual(original, copy);
});

test('keeps asymmetric long sleeves in photo order and splits every row', () => {
  const item = analyzeGarment(picture((x, y) => {
    const dx = Math.abs(x - 100);
    if (y < 15 || y > 182 || dx > Math.min(79, 28 + (y - 15) * 1.25)) return;
    if (dx <= 51 && y <= 156) return red;
    if (dx > 51) return y >= 162 ? red : x < 100 ? blue : green;
  }));
  assert.equal(item.sleeveLayout, 'paired');
  assert.equal(item.sleeves, 'long');
  assert.equal(item.sleeve, null);
  assert.equal(item.shape.profile, 'sweater');
  for (const [arm, color] of [[item.leftArm, blue], [item.rightArm, green]]) {
    assert.equal(arm.data.length, arm.width * arm.height * 4);
    assert.deepEqual(at(arm, arm.width >> 1, arm.height >> 1), color);
    assert.deepEqual(at(arm, arm.width >> 1, arm.height - 1), red);
  }
});

test('kind override selects a new fit without changing the foreground', () => {
  const source = picture(shirt);
  const skirt = analyzeGarment(source, { kind: 'skirt' });
  assert.equal(skirt.type, 'skirt');
  assert.equal(skirt.sleeves, 'none');
  assert.equal(skirt.sleeveLayout, 'none');
  assert.equal(skirt.sleeve, null);
  assert.equal(skirt.leftArm, null);
  assert.equal(skirt.rightArm, null);
  assert.deepEqual(skirt.cutout, analyzeGarment(source).cutout);
  assert.equal(analyzeGarment(source, { kind: 'dress' }).shape.waistY, 0.4);
});

test('rejects invalid inputs, empty photos, unsupported categories and empty fitted panels', () => {
  const item = picture(shirt);
  for (const bad of [null, {}, picture(() => null), { ...item, data: new Uint8Array(item.data) },
    { ...item, width: 1201 }, { ...item, height: 11 }, { ...item, data: item.data.slice(2) }]) {
    assert.equal(analyzeGarment(bad), null);
    assert.equal(analyzeAccessory(bad, 'shoes'), null);
  }
  for (const options of [null, 'top', { kind: 'coat' }, { kind: null }]) {
    assert.equal(analyzeGarment(item, options), null);
  }
  assert.equal(analyzeAccessory(item, 'top'), null);
  const line = picture((x, y) => ((x === 12 && y >= 10 && y < 1190)
    || (y === 70 && x >= 3 && x <= 21)) ? red : undefined, 24, 1200);
  assert.equal(analyzeGarment(line, { kind: 'top' }), null);
});

test('exposes cloneable results for each requested accessory, with toe direction only on shoes', () => {
  const bag = analyzeAccessory(picture((x, y) => {
    if (x >= 28 && x <= 172 && y >= 80 && y <= 170) return red;
    if (y >= 31 && y < 80 && x >= 55 && x <= 145 && (x < 62 || x > 138 || y < 39)) return blue;
  }), 'bag');
  const clip = analyzeAccessory(picture((x, y) => {
    if (x >= 27 && x <= 173 && y >= 86 && y <= 114) return green;
  }), 'headwear');
  const shoes = analyzeAccessory(picture((x, y) => {
    if (x >= 20 && x <= 180 && y <= 142 && y >= 121 - (x - 20) * 0.24) return blue;
  }), 'shoes');
  assert.equal(bag.variant, 'satchel');
  assert.equal(clip.variant, 'clip');
  assert.equal(shoes.toeLeft, true);
  for (const [item, type] of [[bag, 'bag'], [clip, 'headwear'], [shoes, 'shoes']]) {
    assert.equal(item.type, type);
    assert.equal('toeLeft' in item, type === 'shoes');
    assert.equal(item.bounds.width, item.cutout.width);
    assert.ok(item.front.height > 0);
    assert.match(item.trimColor, /^#[0-9a-f]{6}$/);
    assert.deepEqual(structuredClone(item), item);
  }
});
