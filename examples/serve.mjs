import { createServer } from 'node:http';
import { readFile, access } from 'node:fs/promises';
import { extname } from 'node:path';

const root = new URL('../', import.meta.url);
const assets = [
  'vision_bundle.mjs', 'pose_landmarker_lite.task',
  ...['vision_wasm_internal', 'vision_wasm_nosimd_internal']
    .flatMap(name => ['js', 'wasm'].map(ext => 'wasm/' + name + '.' + ext)),
].map(path => '.pose/' + path);

const allowed = new Set([
  ...assets,
  ...['index', 'analyze', 'accessory', 'headwear', 'garment', 'top-panels', 'shoe-profile', 'try-on']
    .map(name => 'src/' + name + '.js'),
  'examples/index.html', 'examples/style.css', 'examples/demo.js', 'examples/pose.js',
  'examples/images/model.jpg', 'examples/images/jacket.jpg', 'examples/images/dress.jpg',
]);

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.jpg': 'image/jpeg',
  '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream',
};

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'",
    "img-src 'self' blob: data:", "connect-src 'self'", "worker-src 'self' blob:",
    "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
  ].join('; '));
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return response.writeHead(405, { Allow: 'GET, HEAD' }).end();
  }
  const path = request.url.split('?')[0].slice(1) || 'examples/index.html';
  if (path === 'capabilities.json') {
    const available = await Promise.all(assets.map(file =>
      access(new URL(file, root)).then(() => true, () => false)));
    return response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ pose: available.every(Boolean) }));
  }
  if (!allowed.has(path)) return response.writeHead(404).end();
  try {
    const body = await readFile(new URL(path, root));
    response.writeHead(200, {
      'Content-Type': types[extname(path)],
      'Content-Length': body.length,
      'Cache-Control': path.startsWith('.pose/') ? 'private, max-age=3600' : 'no-cache',
    }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});

server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => {
  console.log('Garment Cut is running at http://127.0.0.1:' + server.address().port + '/');
});
