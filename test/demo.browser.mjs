import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const demo = new URL('../dist/index.html', import.meta.url);
const sample = name => fileURLToPath(new URL('../examples/images/' + name + '.jpg', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, offline: true,
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('request', request => {
    if (!['data:', 'blob:'].includes(new URL(request.url()).protocol) && request.url() !== demo.href) {
      errors.push('Unexpected request: ' + request.url());
    }
  });

  async function ready() {
    await page.waitForSelector('body[data-ready="true"]', { timeout: 5000 });
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }

  async function exportPng(selector) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
    const bytes = await readFile(await download.path());
    assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.ok(bytes.readUInt32BE(16) > 100 && bytes.readUInt32BE(20) > 100);
  }

  await page.goto(demo.href);
  assert.deepEqual(errors, []);
  await ready();
  assert.match(await page.innerText('#category'), /Top/);
  assert.ok(await page.locator('#cutout').evaluate(canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const alpha = data.filter((_, i) => i % 4 === 3);
    return alpha.includes(0) && alpha.includes(255);
  }));
  await exportPng('#saveCut');
  await page.tap('#dress');
  await ready();
  assert.match(await page.innerText('#category'), /Dress/);
  await page.setInputFiles('#garmentFile', sample('jacket'));
  await ready();
  assert.equal(await page.innerText('#sourceName'), 'jacket.jpg');
  await page.tap('#tryTab');
  await ready();
  assert.ok(await page.isEnabled('#saveFit'));
  assert.ok(await page.evaluate(() =>
    document.querySelector('#output').toDataURL() !== document.querySelector('#person').toDataURL()));
  await page.setInputFiles('#personFile', sample('model'));
  await ready();
  const joint = page.locator('[data-joint="leftShoulder"]');
  assert.ok(await joint.isVisible());
  const before = await joint.getAttribute('transform');
  await joint.press('ArrowRight');
  assert.notEqual(await joint.getAttribute('transform'), before);
  await exportPng('#saveFit');
  assert.deepEqual(errors, []);
  console.log('Offline extraction, custom files, manual fitting and PNG exports passed.');
} finally {
  await browser.close();
}
