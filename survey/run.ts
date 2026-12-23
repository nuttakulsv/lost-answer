import { execFile, execFileSync } from 'node:child_process';
import { startLostAnswer } from '../src/index.ts';
import { startProvider } from '../test/provider.ts';

// One charge per client. The provider takes the money, and the first answer is lost.
const node = (name: string) => [process.execPath, 'clients/node.mjs', name];
const python = (name: string) => ['.venv/bin/python', 'clients/python.py', name];
const go = (name: string) => ['clients/go/survey', name];
const php = (name: string) => ['php', 'clients/php.php', name];
const java = (name: string) => ['java', '-cp', 'clients/java', 'Survey', name];
const clients: [string, string[]][] = [
  ['Node fetch', node('fetch')],
  ['axios', node('axios')],
  ['axios-retry, defaults', node('axios-retry')],
  ['axios-retry, Idempotency-Key set', node('axios-retry-key')],
  ['retry-axios, defaults', node('retry-axios')],
  ['p-retry around axios.post', node('p-retry')],
  ['got', node('got')],
  ['got, POST added to retry.methods', node('got-post')],
  ['ky', node('ky')],
  ['ky, POST added to retry.methods', node('ky-post')],
  ['undici RetryAgent', node('undici-retry')],
  ['stripe-node', node('stripe')],
  ['omise-node', node('omise')],
  ['Python requests', python('requests')],
  ['requests + urllib3 Retry', python('requests-retry')],
  ['requests + Retry(allowed_methods=None)', python('requests-retry-all')],
  ['httpx, retries=3', python('httpx')],
  ['stripe-python', python('stripe')],
  ['stripe-python, max_network_retries=2', python('stripe-retry')],
  ['Go net/http', go('net-http')],
  ['Go net/http, Idempotency-Key set', go('net-http-key')],
  ['PHP curl', php('curl')],
  ['PHP curl, Idempotency-Key set', php('curl-key')],
  ['PHP curl, CURLOPT_FRESH_CONNECT', php('curl-fresh')],
  ['Guzzle', php('guzzle')],
  ['Java HttpClient', java('HttpClient')],
  ['Java HttpURLConnection', java('HttpURLConnection')],
  [
    'Java HttpURLConnection, sun.net.http.retryPost=false',
    ['java', '-Dsun.net.http.retryPost=false', ...java('HttpURLConnection').slice(1)],
  ],
];
execFileSync('go', ['build', '-o', 'survey', 'main.go'], { cwd: 'clients/go' });
execFileSync('javac', ['Survey.java'], { cwd: 'clients/java' });

async function measure(command: string[], warm: string) {
  const provider = await startProvider();
  const proxy = await startLostAnswer({ target: provider.url });
  const said = await new Promise<string>((done) =>
    execFile(command[0]!, [...command.slice(1), proxy.url, warm], (err, _out, stderr) =>
      done(stderr.trim().split('\n').at(-1)! || (err ? `exit ${err.code}` : 'success')),
    ),
  );
  await proxy.close();
  provider.close();
  const [result, ...rest] = proxy.report();
  if (!result || rest.length) throw new Error(`${command.join(' ')}: expected one charge. ${said}`);
  return {
    sent: result.attempts.length,
    keyed: result.attempts.every((a) => a.key),
    charges: provider.charges.length,
    verdict: result.verdict,
    said,
  };
}

console.log('| Client | Connection | Requests sent | Same key | Charges | Verdict |');
console.log('| --- | --- | ---: | --- | ---: | --- |');
for (const [name, command] of clients) {
  const [fresh, warm] = await Promise.all([measure(command, 'fresh'), measure(command, 'warm')]);
  const same = fresh.verdict === warm.verdict && fresh.sent === warm.sent;
  for (const [kind, r] of same
    ? [['any', fresh] as const]
    : [['new', fresh] as const, ['reused', warm] as const]) {
    console.log(
      `| ${name} | ${kind} | ${r.sent} | ${r.keyed ? 'yes' : 'no key'} | ${r.charges} | ${r.verdict} |`,
    );
    if (process.env.VERBOSE) console.log(`    ${r.said}`);
  }
}
