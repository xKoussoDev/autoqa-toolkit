import { request as http, type IncomingMessage } from 'node:http';
import { request as https } from 'node:https';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { BrowserLimitError } from '../core/contracts.js';

export const maxResponseBytes = 5 * 1024 * 1024;
export const maxActiveRequests = 4;
export const maxSessionRequests = 128;
export const maxSessionBytes = 32 * 1024 * 1024;
const maxWaitingRequests = 32;

export class RequestBudget {
  private requests = 0;
  private received = 0;
  private decoded = 0;

  constructor(
    private readonly requestLimit = maxSessionRequests,
    private readonly byteLimit = maxSessionBytes,
  ) {}

  startRequest() {
    if (this.requests >= this.requestLimit)
      throw new BrowserLimitError('Browser session request limit exceeded.');
    this.requests++;
  }

  checkDeclaredLength(length: number) {
    if (length > this.byteLimit - this.received)
      throw new BrowserLimitError('Browser session byte limit exceeded.');
  }

  addReceived(length: number) {
    this.received += length;
    if (this.received > this.byteLimit)
      throw new BrowserLimitError('Browser session byte limit exceeded.');
  }

  addDecoded(length: number) {
    this.decoded += length;
    if (this.decoded > this.byteLimit)
      throw new BrowserLimitError(
        'Browser session decoded byte limit exceeded.',
      );
  }
}

export class RequestPool {
  private active = 0;
  private readonly waiting = new Set<() => void>();

  private async acquire(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.active < maxActiveRequests) {
      this.active++;
      return;
    }
    if (this.waiting.size >= maxWaitingRequests)
      throw new BrowserLimitError('Browser request queue full.');
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        this.waiting.delete(grant);
        reject(signal.reason);
      };
      const grant = () => {
        this.waiting.delete(grant);
        signal.removeEventListener('abort', cancel);
        resolve();
      };
      this.waiting.add(grant);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  async run(signal: AbortSignal, task: () => Promise<void>) {
    await this.acquire(signal);
    try {
      signal.throwIfAborted();
      await task();
    } finally {
      const next = this.waiting.values().next().value;
      if (next) next();
      else this.active--;
    }
  }
}

function checkSize(size: number) {
  if (size > maxResponseBytes)
    throw new BrowserLimitError('Browser response size limit exceeded.');
}

function decoder(encoding: string) {
  switch (encoding.toLowerCase().trim()) {
    case 'identity':
      return;
    case 'gzip':
      return createGunzip();
    case 'br':
      return createBrotliDecompress();
    case 'deflate':
      return createInflate();
    default:
      throw new BrowserLimitError('Unsupported response encoding.');
  }
}

async function readBody(
  response: IncomingMessage,
  signal: AbortSignal,
  budget: RequestBudget,
) {
  checkSize(Number(response.headers['content-length'] ?? 0));
  budget.checkDeclaredLength(Number(response.headers['content-length'] ?? 0));
  const decode = decoder(response.headers['content-encoding'] ?? 'identity');
  let received = 0;
  let decoded = 0;
  let body = Buffer.alloc(0);
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      received += chunk.length;
      try {
        budget.addReceived(chunk.length);
        checkSize(received);
        done(null, chunk);
      } catch (error) {
        done(error as Error);
      }
    },
  });
  const collect = new Writable({
    write(chunk: Buffer, _encoding, done) {
      decoded += chunk.length;
      try {
        budget.addDecoded(chunk.length);
        checkSize(decoded);
        // Coalesce tiny chunks so retained allocations stay bounded.
        if (decoded > body.length) {
          const larger = Buffer.allocUnsafe(
            Math.min(
              maxResponseBytes,
              Math.max(decoded, body.length * 2, 16384),
            ),
          );
          body.copy(larger, 0, 0, decoded - chunk.length);
          body = larger;
        }
        chunk.copy(body, decoded - chunk.length);
        done();
      } catch (error) {
        done(error as Error);
      }
    },
  });
  if (decode) await pipeline(response, limit, decode, collect, { signal });
  else await pipeline(response, limit, collect, { signal });
  return body.subarray(0, decoded);
}

// Node's HTTP client never follows redirects automatically.
export async function readResponse(
  url: URL,
  method: string,
  requestHeaders: Record<string, string>,
  signal: AbortSignal,
  budget: RequestBudget,
) {
  signal.throwIfAborted();
  budget.startRequest();
  const send = url.protocol === 'https:' ? https : http;
  const headers: Record<string, string> = {
    'accept-encoding': 'gzip, deflate, br',
  };
  for (const key of [
    'accept',
    'accept-language',
    'user-agent',
    'referer',
    'origin',
    'cookie',
    'range',
  ]) {
    const value = requestHeaders[key];
    if (value) headers[key] = value;
  }
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = send(url, { method, headers, signal, agent: false }, resolve);
    req.on('error', reject);
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      reject(new Error('Unsupported upgrade.'));
    });
    req.end();
  });
  try {
    const status = response.statusCode!;
    const body =
      method === 'HEAD' || status === 204 || status === 304
        ? Buffer.alloc(0)
        : await readBody(response, signal, budget);
    const result: Record<string, string> = Object.create(null);
    for (const [name, value] of Object.entries(response.headers)) {
      if (
        value === undefined ||
        [
          'connection',
          'transfer-encoding',
          'content-length',
          'content-encoding',
          'keep-alive',
          'trailer',
          'upgrade',
          'alt-svc',
        ].includes(name)
      )
        continue;
      result[name] = Array.isArray(value) ? value.join('\n') : value;
    }
    return { status, headers: result, body };
  } finally {
    response.destroy();
  }
}
