// node clients/node.mjs <case> <base url> <warm>
import http from 'node:http';
const [name, base, warm] = process.argv.slice(2);
const url = `${base}/charges`;
const body = { amount: 10000, currency: 'thb' };

const cases = {
  fetch: async () => ({
    get: () => fetch(url).then((r) => r.text()),
    pay: () => fetch(url, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.text()),
  }),
  async axios() {
    const { default: axios } = await import('axios');
    const client = axios.create({ httpAgent: new http.Agent({ keepAlive: true }) });
    return { get: () => client.get(url), pay: () => client.post(url, body) };
  },
  async 'axios-retry'() {
    const { default: axios } = await import('axios');
    const { default: axiosRetry } = await import('axios-retry');
    const client = axios.create({ httpAgent: new http.Agent({ keepAlive: true }) });
    axiosRetry(client, { retries: 3 });
    return { get: () => client.get(url), pay: () => client.post(url, body) };
  },
  async 'axios-retry-key'() {
    const { default: axios } = await import('axios');
    const { default: axiosRetry } = await import('axios-retry');
    const client = axios.create();
    axiosRetry(client, { retries: 3 });
    const headers = { 'idempotency-key': 'order-1' };
    return { get: () => client.get(url), pay: () => client.post(url, body, { headers }) };
  },
  async 'retry-axios'() {
    const { default: axios } = await import('axios');
    const rax = await import('retry-axios');
    const client = axios.create({ httpAgent: new http.Agent({ keepAlive: true }) });
    rax.attach(client);
    return { get: () => client.get(url), pay: () => client.post(url, body) };
  },
  async 'p-retry'() {
    const { default: axios } = await import('axios');
    const { default: pRetry } = await import('p-retry');
    const client = axios.create({ httpAgent: new http.Agent({ keepAlive: true }) });
    return { get: () => client.get(url), pay: () => pRetry(() => client.post(url, body)) };
  },
  async got() {
    const { default: got } = await import('got');
    const client = got.extend({ agent: { http: new http.Agent({ keepAlive: true }) } });
    return { get: () => client(url).text(), pay: () => client.post(url, { json: body }).text() };
  },
  async 'got-post'() {
    const { default: got } = await import('got');
    const client = got.extend({ retry: { methods: ['GET', 'POST'] } });
    return { get: () => client(url).text(), pay: () => client.post(url, { json: body }).text() };
  },
  async ky() {
    const { default: ky } = await import('ky');
    return { get: () => ky(url).text(), pay: () => ky.post(url, { json: body }).text() };
  },
  async 'ky-post'() {
    const { default: ky } = await import('ky');
    const client = ky.create({ retry: { methods: ['get', 'post'] } });
    return { get: () => client(url).text(), pay: () => client.post(url, { json: body }).text() };
  },
  async 'undici-retry'() {
    const { Agent, RetryAgent, request } = await import('undici');
    const dispatcher = new RetryAgent(new Agent());
    const send = (method, data) =>
      request(url, { dispatcher, method, body: data }).then((r) => r.body.text());
    return { get: () => send('GET'), pay: () => send('POST', JSON.stringify(body)) };
  },
  async stripe() {
    const { default: Stripe } = await import('stripe');
    const { hostname, port } = new URL(base);
    const client = new Stripe('sk_test_survey', { host: hostname, port, protocol: 'http' });
    return {
      get: () => client.paymentIntents.list(),
      pay: () => client.paymentIntents.create(body),
    };
  },
  async omise() {
    // omise-node has no port option, so the port is added on the way out.
    const { hostname, port } = new URL(base);
    const original = http.request;
    http.request = (options, ...rest) => original({ ...options, port }, ...rest);
    const { default: Omise } = await import('omise');
    const client = Omise({ secretKey: 'skey_test_survey', host: hostname, scheme: 'http' });
    return { get: () => client.charges.list(), pay: () => client.charges.create(body) };
  },
};

const client = await cases[name]();
if (warm === 'warm') await client.get();
await client.pay().catch((err) => console.error(String(err.cause ?? err.message ?? err)));
process.exit(0);
