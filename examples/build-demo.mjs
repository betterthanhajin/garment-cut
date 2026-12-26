import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const file = path => new URL(path, import.meta.url);
const samples = {};
for (const name of ['jacket', 'dress', 'model']) {
  const jpeg = await readFile(file('images/' + name + '.jpg'), 'base64');
  samples[name] = 'data:image/jpeg;base64,' + jpeg;
}

const bundle = await build({
  entryPoints: [fileURLToPath(file('demo.js'))],
  bundle: true,
  format: 'esm',
  minify: true,
  write: false,
  define: {
    'import.meta.standalone': 'true',
    'import.meta.embeddedSamples': JSON.stringify(samples),
  },
});
const script = bundle.outputFiles[0].text;
const style = (await readFile(file('style.css'), 'utf8')).replaceAll('\r\n', '\n');
const license = await readFile(file('../LICENSE'), 'utf8');

// Permit only this script and stylesheet, even when opened without HTTP headers.
const hash = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const policy = [
  "default-src 'none'", "base-uri 'none'", "form-action 'none'", "img-src data: blob:",
  'script-src ' + hash(script), 'style-src ' + hash(style),
].join('; ');

let html = await readFile(file('index.html'), 'utf8');
for (const [tag, replacement] of [
  ['<link rel="stylesheet" href="/examples/style.css">',
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">\n  <style>' + style + '</style>'],
  ['<script type="module" src="/examples/demo.js"></script>', '<script type="module">' + script + '</script>'],
]) {
  if (!html.includes(tag)) throw new Error('Missing demo tag: ' + tag);
  html = html.replace(tag, () => replacement);
}
html += '<!--\n' + license + '-->\n';

await mkdir(file('../dist/'), { recursive: true });
await writeFile(file('../dist/index.html'), html);
console.log('Built dist/index.html (' + Math.ceil(Buffer.byteLength(html) / 1024) + ' KiB)');
