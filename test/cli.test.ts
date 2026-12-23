import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { startProvider } from './provider.ts';

const run = (...args: string[]) =>
  new Promise<{ code: number; out: string }>((done) => {
    execFile(process.execPath, ['src/cli.ts', '--port', '0', ...args], (err, stdout, stderr) =>
      done({ code: err ? Number(err.code) : 0, out: stdout + stderr }),
    );
  });
const app = (code: string) => ['--', process.execPath, '-e', code];
const POST = `const pay = () => fetch(process.env.LOST_ANSWER_URL + '/charges',
  { method: 'POST', body: '{}', headers: { 'idempotency-key': 'k' } }).catch(() => {});`;

test('exit codes: unsafe 1, safe 0, command failure passed on, untested 2', async (t) => {
  const provider = await startProvider();
  t.after(provider.close);
  const target = ['--target', provider.url];
  const [unsafe, safe, failed, untested, wrong] = await Promise.all([
    run(...target, ...app(`${POST} pay()`)),
    run(...target, ...app(`${POST} pay().then(pay)`)),
    run(...target, ...app(`${POST} pay().then(pay).then(() => process.exit(7))`)),
    run(...target, ...app('')),
    run('--target', 'nope'),
  ]);
  assert.equal(unsafe.code, 1);
  assert.match(unsafe.out, /NEVER FOUND OUT/);
  assert.equal(safe.code, 0);
  assert.match(safe.out, /1 operations, 0 unsafe/);
  assert.equal(failed.code, 7);
  assert.equal(untested.code, 2);
  assert.equal(wrong.code, 2);
});
