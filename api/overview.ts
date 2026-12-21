import type { IncomingMessage, ServerResponse } from 'node:http';
import sample from '../data/sample.json' with { type: 'json' };

export default function overview(_request: IncomingMessage, response: ServerResponse): void {
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');
  response.end(sample.word);
}
