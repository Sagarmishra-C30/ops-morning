import assert from 'node:assert/strict';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { test } from 'node:test';
import overview from '../api/overview.ts';

test('the overview returns the sample word as plain text', (context) => {
  const request = new IncomingMessage(new Socket());
  const response = new ServerResponse(request);
  const end = context.mock.method(response, 'end');

  overview(request, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.getHeader('Content-Type'), 'text/plain; charset=utf-8');
  assert.equal(end.mock.callCount(), 1);
  assert.deepEqual(end.mock.calls[0].arguments, ['ready']);
});
