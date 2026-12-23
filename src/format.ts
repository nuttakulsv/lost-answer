import type { Result, Verdict } from './index.ts';

const MEANING: Record<Verdict, string> = {
  safe: 'SAFE             the app found out what happened, and it happened once',
  'nothing-happened': 'SAFE             the provider did nothing',
  'done-twice':
    'DONE TWICE       the customer paid twice. Retry with the same idempotency key.\n' +
    '                    Two separate orders with the same body? Tell them apart with --ref.',
  'never-found-out':
    'NEVER FOUND OUT  the provider did it and the app does not know.\n' +
    '                    Retry with the same key, or ask the provider before giving up.',
};

export const isSafe = (r: Result) => r.verdict === 'safe' || r.verdict === 'nothing-happened';

export function format(results: Result[]): string {
  const blocks = results.map((r) => {
    const attempts = r.attempts.map((a, i) =>
      [
        `  ${i + 1}`,
        a.answered ? 'answered   ' : 'answer lost',
        a.status || 'no reply',
        a.resultId ?? '-',
        a.key ? `key ${a.key}` : 'no key',
      ].join('  '),
    );
    if (r.lookedUp) attempts.push('  +  looked it up later');
    return [
      `${r.method} ${r.path}${r.ref && r.ref !== r.attempts[0]?.key ? `  ${r.ref}` : ''}`,
      ...attempts,
      `  => ${MEANING[r.verdict]}`,
    ].join('\n');
  });
  const unsafe = results.filter((r) => !isSafe(r)).length;
  return `${blocks.join('\n\n')}\n\n${results.length} operations, ${unsafe} unsafe`;
}
