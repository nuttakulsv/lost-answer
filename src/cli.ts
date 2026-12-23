#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { format, isSafe } from './format.ts';
import { startLostAnswer } from './index.ts';

const HELP = `lost-answer: your provider took the money and the answer got lost. What does your app do?

  lost-answer --target <url> [options] [-- command]

Point your app's provider URL at the proxy, then place an order. With a command, the proxy
runs it with LOST_ANSWER_URL set, and reports when it ends. Without one, press Ctrl-C.

  --target <url>     the provider, in test mode
  --port <n>         default 4010
  --host <address>   default 127.0.0.1
  --mode <mode>      lose: the provider does the work, the answer is lost (default)
                     late: the connection drops, the provider does the work after --delay
  --times <n>        answers that each operation loses in a row (default 1)
  --delay <ms>       for --mode late (default 5000)
  --only <text>      only paths that contain this text, such as /charges
  --ref <field>      body field that identifies the order, such as metadata.order_id,
                     or "key" when every idempotency key is an order of its own
  --key-header <h>   default idempotency-key
  --settle <ms>      wait this long after the command ends, for background retries (default 0)
  --json             print the report as JSON

Exit code: 0 safe, 1 unsafe, 2 wrong usage or nothing went through the proxy.
If everything is safe, the command's own exit code is passed on.
`;

function usage(message: string): never {
  console.error(`${message}\n\n${HELP}`);
  process.exit(2);
}

function options() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        target: { type: 'string' },
        port: { type: 'string', default: '4010' },
        host: { type: 'string' },
        mode: { type: 'string', default: 'lose' },
        times: { type: 'string', default: '1' },
        delay: { type: 'string', default: '5000' },
        only: { type: 'string' },
        ref: { type: 'string' },
        'key-header': { type: 'string' },
        settle: { type: 'string', default: '0' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    return usage((err as Error).message);
  }
}

const { values, positionals } = options();
if (values.help) {
  console.log(HELP);
  process.exit(0);
}
if (!values.target || !URL.canParse(values.target)) usage('--target needs a URL');
if (values.mode !== 'lose' && values.mode !== 'late') usage('--mode is lose or late');
const number = (name: 'port' | 'times' | 'delay' | 'settle') =>
  /^\d+$/.test(values[name]) ? Number(values[name]) : usage(`--${name} needs a whole number`);
const settle = number('settle');

const proxy = await startLostAnswer({
  target: values.target,
  port: number('port'),
  host: values.host,
  mode: values.mode,
  times: number('times'),
  delayMs: number('delay'),
  only: values.only,
  ref: values.ref,
  keyHeader: values['key-header'],
}).catch((err: Error) => usage(err.message));
console.error(`lost-answer: ${proxy.url} -> ${values.target}`);

const [command, ...args] = positionals;
let code = 0;
if (command) {
  code = await new Promise<number>((done) => {
    const child = spawn(command, args, {
      stdio: 'inherit',
      env: { ...process.env, LOST_ANSWER_URL: proxy.url },
    });
    child.on('error', (err) => {
      console.error(err.message);
      done(2);
    });
    child.on('exit', (status) => done(status ?? 1));
  });
  await sleep(settle);
} else {
  await new Promise((done) => process.once('SIGINT', done));
}
await proxy.close();

const results = proxy.report();
console.log(values.json ? JSON.stringify(results, null, 2) : `\n${format(results)}`);
if (!results.length) {
  console.error('Nothing went through the proxy, so nothing was tested. Is your app using it?');
  process.exit(2);
}
process.exit(results.every(isSafe) ? code : 1);
