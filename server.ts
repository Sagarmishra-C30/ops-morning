import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import overview from './api/overview.ts';

const page = readFileSync(new URL('./public/index.html', import.meta.url));
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);

createServer((request, response) => {
  const path = request.url?.split('?', 1)[0];

  if (path === '/api/overview') {
    overview(request, response);
    return;
  }

  if (path === '/' || path === '/index.html') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(page);
    return;
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Not found');
}).listen(port, host, () => {
  console.log(`Ops morning is running at http://${host}:${port}`);
});
