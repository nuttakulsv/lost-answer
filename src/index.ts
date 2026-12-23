import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { Operations, judge, readId, readRef, type Operation, type Verdict } from './operations.ts';

export type { Attempt, Operation, Verdict } from './operations.ts';

export interface Options {
  /** The provider's base URL. Use its test mode. */
  target: string;
  /** 0, the default, picks a free port. */
  port?: number;
  /** Interface to listen on. 127.0.0.1 unless you say otherwise. */
  host?: string;
  /**
   * `lose`: pass the request on, then hang up instead of answering.
   * `late`: hang up at once, and pass the request on only after `delayMs`.
   */
  mode?: 'lose' | 'late';
  /** How many answers in a row each operation loses. Default 1. */
  times?: number;
  /** For `late`. Default 5000. */
  delayMs?: number;
  /** Only touch requests whose path contains this text. Everything else passes through. */
  only?: string;
  /**
   * Body field that identifies the order, such as `metadata.order_id`. Or `key`: every
   * idempotency key is an order of its own, so a retry with a new key is not recognised.
   */
  ref?: string;
  /** Default `idempotency-key`. */
  keyHeader?: string;
}

export interface Result extends Operation {
  verdict: Verdict;
}

export interface LostAnswer {
  url: string;
  report(): Result[];
  /** Waits for delayed requests, then stops. */
  close(): Promise<void>;
}

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

const LIVE_KEY = /\b(sk|rk)_live_|\bskey_(?!test_)/;
const HOP_BY_HOP = ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'upgrade'];

export async function startLostAnswer(options: Options): Promise<LostAnswer> {
  const { mode = 'lose', times = 1, delayMs = 5000, only = '', ref } = options;
  const keyHeader = (options.keyHeader ?? 'idempotency-key').toLowerCase();
  const target = new URL(options.target);
  if (!/^https?:$/.test(target.protocol)) throw new Error('target must be an http or https URL');
  const operations = new Operations();
  const pending = new Set<Promise<void>>();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = req.url ?? '/';
    // An absolute URL here would mean we are being used as a forward proxy.
    if (!path.startsWith('/')) return plain(res, 400, 'lost-answer only serves its own target');
    if (usesLiveKey(req.headers.authorization)) {
      return plain(res, 400, 'lost-answer refuses live keys. Use a test key.');
    }
    const body = await readAll(req);
    const method = req.method ?? 'GET';
    const forward = () => send(target, method, path, req.headers, body);

    if (method !== 'POST' || !path.includes(only)) {
      const answer = await forward();
      if (!res.destroyed) operations.saw(path, answer.status, answer.body.toString());
      return reply(res, answer);
    }

    const key = req.headers[keyHeader] as string | undefined;
    const { op, attempt } = operations.attempt({
      method,
      path: path.split('?')[0]!,
      body,
      key,
      ref: ref === 'key' ? key : ref && readRef(body, ref),
    });
    const run = async () => {
      const answer = await forward();
      attempt.status = answer.status;
      attempt.resultId = readId(answer.body.toString());
      return answer;
    };
    if (op.attempts.length > times) {
      const answer = await run();
      // The app may have timed out while the provider was still working.
      if (res.destroyed) return;
      attempt.answered = true;
      // A refund, for example, shows that the app knows about the charge.
      operations.saw(path, answer.status, answer.body.toString(), op);
      return reply(res, answer);
    }
    if (mode === 'late') {
      req.socket.destroy();
      await new Promise((done) => setTimeout(done, delayMs));
    }
    // The provider may be down for real. Then nothing happened, and the status stays 0.
    await run().catch(() => {});
    req.socket.destroy();
  }

  const server = http.createServer((req, res) => {
    const work = handle(req, res)
      .catch((err: Error) => plain(res, 502, `could not reach the target: ${err.message}`))
      .finally(() => pending.delete(work));
    pending.add(work);
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', done);
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    report: () => operations.all.map((op) => ({ ...op, verdict: judge(op) })),
    async close() {
      while (pending.size) await Promise.all(pending);
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

function send(
  target: URL,
  method: string,
  path: string,
  headers: IncomingHttpHeaders,
  body: Buffer,
): Promise<Answer> {
  const clean = { ...headers };
  // Ask for an uncompressed answer, because we look for ids in it.
  for (const name of [...HOP_BY_HOP, 'host', 'accept-encoding', 'expect']) delete clean[name];
  if (body.length) clean['content-length'] = String(body.length);
  const client = target.protocol === 'https:' ? https : http;
  return new Promise((done, fail) => {
    const req = client.request(
      {
        hostname: target.hostname.replace(/^\[|\]$/g, ''),
        port: target.port,
        path: target.pathname.replace(/\/$/, '') + path,
        method,
        headers: clean,
      },
      (res) => {
        readAll(res).then(
          (b) => done({ status: res.statusCode ?? 502, headers: res.headers, body: b }),
          fail,
        );
      },
    );
    req.on('error', fail);
    req.end(body);
  });
}

function reply(res: ServerResponse, answer: Answer) {
  const headers = { ...answer.headers };
  for (const name of HOP_BY_HOP) delete headers[name];
  res.writeHead(answer.status, headers);
  res.end(answer.body);
}

function plain(res: ServerResponse, status: number, message: string) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, { 'content-type': 'text/plain' });
  res.end(`${message}\n`);
}

async function readAll(stream: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function usesLiveKey(authorization = '') {
  const [scheme, value = ''] = authorization.split(' ');
  const text = /^basic$/i.test(scheme!) ? Buffer.from(value, 'base64').toString() : value;
  return LIVE_KEY.test(text);
}
