import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  readResponse,
  RequestBudget,
} from '../src/adapters/browser-requests.js';
import { BrowserLimitError } from '../src/core/contracts.js';

describe('browser session budgets', () => {
  it('counts every request attempt, including failed attempts and redirect hops', () => {
    const budget = new RequestBudget(2, 100);
    budget.startRequest();
    budget.startRequest();
    expect(() => budget.startRequest()).toThrow(BrowserLimitError);
  });

  it('keeps encoded and decoded byte totals across transfers', () => {
    const budget = new RequestBudget(4, 10);
    budget.addReceived(6);
    budget.addDecoded(8);
    budget.checkDeclaredLength(4);
    budget.addReceived(4);
    budget.addDecoded(2);
    expect(() => budget.addReceived(1)).toThrow('session byte limit');
    expect(() => budget.addDecoded(1)).toThrow('session decoded byte limit');
  });

  it('rejects a later streamed response before its bytes exceed the session budget', async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      requests++;
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write('123456');
      response.end('7890');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    try {
      const url = new URL(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
      );
      const budget = new RequestBudget(2, 15);
      await expect(
        readResponse(url, 'GET', {}, new AbortController().signal, budget),
      ).resolves.toMatchObject({
        status: 200,
        body: Buffer.from('1234567890'),
      });
      await expect(
        readResponse(url, 'GET', {}, new AbortController().signal, budget),
      ).rejects.toThrow('session byte limit');
      await expect(
        readResponse(url, 'GET', {}, new AbortController().signal, budget),
      ).rejects.toThrow('session request limit');
      expect(requests).toBe(2);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('counts expanded content separately from compressed bytes', async () => {
    const compressed = gzipSync('x'.repeat(100));
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-encoding': 'gzip' }).end(compressed);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    try {
      const url = new URL(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
      );
      await expect(
        readResponse(
          url,
          'GET',
          {},
          new AbortController().signal,
          new RequestBudget(2, 50),
        ),
      ).rejects.toThrow('session decoded byte limit');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
