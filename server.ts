import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import overview from './api/overview.ts';

const assets = new Map([
  ['/index.html', { type: 'text/html', body: readFileSync(new URL('./public/index.html', import.meta.url)) }],
  ['/style.css', { type: 'text/css', body: readFileSync(new URL('./public/style.css', import.meta.url)) }],
  ['/app.js', { type: 'text/javascript', body: readFileSync(new URL('./public/app.js', import.meta.url)) }],
]);
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);

createServer((request, response) => {
  const path = request.url?.split('?', 1)[0] ?? '';

  if (path === '/api/overview') {
    overview(request, response);
    return;
  }

  const asset = assets.get(path === '/' ? '/index.html' : path);
  if (asset) {
    response.setHeader('Content-Type', `${asset.type}; charset=utf-8`);
    response.end(asset.body);
    return;
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Not found');
}).listen(port, host, () => {
  console.log(`Ops morning is running at http://${host}:${port}`);
});
