import { createHash } from 'node:crypto';

/** One request that the app sent for an operation, and what became of it. */
export interface Attempt {
  key?: string;
  /** False when we hung up on the app instead of answering. */
  answered: boolean;
  /** The provider's status. 0 while waiting for it, or when it could not be reached. */
  status: number;
  /** `id` from the provider's answer. Two ids mean the provider did the work twice. */
  resultId?: string;
}

/** Something the app wants done once, such as one charge, with every attempt at it. */
export interface Operation {
  method: string;
  path: string;
  ref?: string;
  fingerprint: string;
  attempts: Attempt[];
  /** The app saw the result in some other answer after the provider had done the work. */
  lookedUp: boolean;
}

export type Verdict = 'safe' | 'done-twice' | 'never-found-out' | 'nothing-happened';

export interface Incoming {
  method: string;
  path: string;
  body: Buffer;
  key?: string;
  ref?: string;
}

const worked = (a: Attempt) => a.status >= 200 && a.status < 300;

export class Operations {
  readonly all: Operation[] = [];

  /** Finds the operation that this request is another attempt at, or starts a new one. */
  attempt(req: Incoming): { op: Operation; attempt: Attempt } {
    const fingerprint = createHash('sha256')
      .update(`${req.method} ${req.path}\n`)
      .update(req.ref ?? req.body)
      .digest('hex');
    const op =
      this.all.find(
        (o) =>
          req.key !== undefined &&
          o.path === req.path &&
          o.method === req.method &&
          o.attempts.some((a) => a.key === req.key),
      ) ??
      this.all.find((o) => o.fingerprint === fingerprint && !o.attempts.some((a) => a.answered)) ??
      this.start(req, fingerprint);
    const attempt: Attempt = { key: req.key, answered: false, status: 0 };
    op.attempts.push(attempt);
    return { op, attempt };
  }

  /** Any other answer that the app received. It may tell the app what it did not hear before. */
  saw(path: string, status: number, body: string, itself?: Operation) {
    if (status < 200 || status >= 300) return;
    // Whole segments, so that charge 1 is not found in /charges/12.
    const inPath = new Set(path.split(/[/?&=]/).map(decode));
    for (const op of this.all) {
      if (op === itself) continue;
      for (const a of op.attempts.filter(worked)) {
        const names = [a.resultId, a.key, op.ref].filter((n): n is string => !!n);
        if (names.some((n) => inPath.has(n)) || (a.resultId && mentions(body, a.resultId)))
          op.lookedUp = true;
      }
    }
  }

  private start(req: Incoming, fingerprint: string): Operation {
    const op: Operation = {
      method: req.method,
      path: req.path,
      ref: req.ref,
      fingerprint,
      attempts: [],
      lookedUp: false,
    };
    this.all.push(op);
    return op;
  }
}

export function judge(op: Operation): Verdict {
  const effects = op.attempts.filter(worked);
  if (!effects.length) return 'nothing-happened';
  // The provider's id is the best evidence. Without one, trust the key, and count every
  // attempt without a key as new work.
  const results = new Set(effects.map((a, i) => a.resultId ?? a.key ?? `attempt ${i}`));
  if (results.size > 1) return 'done-twice';
  return op.lookedUp || effects.some((a) => a.answered) ? 'safe' : 'never-found-out';
}

/** Reads `order_id` or `metadata.order_id` from a JSON body, or a field of a form. */
export function readRef(body: Buffer, field: string): string | undefined {
  const text = body.toString();
  try {
    let value: any = JSON.parse(text);
    for (const part of field.split('.')) value = value?.[part];
    return value === undefined || value === null ? undefined : String(value);
  } catch {
    const [head, ...rest] = field.split('.');
    const name = head + rest.map((p) => `[${p}]`).join('');
    return new URLSearchParams(text).get(name) ?? undefined;
  }
}

export function readId(body: string): string | undefined {
  try {
    const id = JSON.parse(body)?.id;
    return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined;
  } catch {
    return undefined;
  }
}

function mentions(body: string, id: string) {
  return (
    body.includes(`"${id}"`) || (/^\d+$/.test(id) && new RegExp(`"id":\\s*${id}\\b`).test(body))
  );
}

function decode(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
