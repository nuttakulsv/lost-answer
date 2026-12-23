# Design notes

## Which requests belong together

A verdict is about an order, but the proxy only sees requests. Two requests are the same operation when

1. method, path and idempotency key are the same, or
2. method, path and body (or the `--ref` field) are the same, and no attempt has been answered yet.

Rule 2 exists to catch the worst bug, a retry with a new key. It also means that two customers who buy the same thing at the same moment look like one. That is a false alarm in a load test and right in a test that places one order, which is the main use. The report says so next to the verdict, and `--ref` turns the guess into a fact.

## What counts as done twice

The provider's `id` in the answer is the evidence, then the key, then the plain number of attempts. The `id` comes first because a key only helps if the provider honours it. A provider that ignores the header returns a new `id`, and that is a double charge whatever the client did.

## What counts as finding out

Any answer that reaches the app after the work was done and names the charge: its id or key in the path, or its id in the body, such as in a list of recent charges. The order matters. In `late` mode an app can ask, hear "no such charge", and be charged a second later. A lookup before the work is done does not count.

A refund counts too. You cannot refund a charge you do not know about.

## Why the request is held in memory

The proxy has to know that the provider finished before it hangs up. So it reads the whole answer first. Payment requests are small. For uploads this would be the wrong design.

## Safety

- Listens on 127.0.0.1 unless `--host` says otherwise.
- Only talks to `--target`. Absolute request URLs are refused, so it cannot be used as an open proxy.
- Refuses live Stripe and Omise keys before anything is sent.
- The report has paths without query strings, ids and idempotency keys. Bodies and authorization headers are never printed.
- An empty report exits with 2, not 0. A test that never reached the proxy proves nothing.

## Left out

- **Losing the request instead of the answer.** Nothing was charged, so nothing can be wrong about money. Toxiproxy does this well.
- **Sending requests twice.** That tests the provider, or your webhook handler, and needs a different verdict.
- **Reading the provider's own ledger.** It would settle every doubt, and it would need an adapter per provider.
