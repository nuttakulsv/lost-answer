import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A payment provider in memory. `honoursKeys: false` charges again on every request. */
export async function startProvider({ honoursKeys = true, delayMs = 0 } = {}) {
  const charges: { id: string; key?: string; order?: string }[] = [];
  const seen: { path: string; headers: Record<string, unknown> }[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (delayMs) await new Promise((done) => setTimeout(done, delayMs));
    seen.push({ path: req.url!, headers: req.headers });
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET') {
      const id = req.url!.match(/\/charges\/([^/?]+)/)?.[1];
      if (!id) return send(200, { data: charges });
      const found = charges.find((c) => c.id === id || c.key === id);
      return found ? send(200, found) : send(404, { error: 'no such charge' });
    }
    if (raw.includes('declined')) return send(402, { error: 'declined' });
    const key = req.headers['idempotency-key'] as string | undefined;
    let charge = honoursKeys && key ? charges.find((c) => c.key === key) : undefined;
    if (!charge) charges.push((charge = { id: `ch_${charges.length + 1}`, key }));
    send(200, charge);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    charges,
    seen,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
