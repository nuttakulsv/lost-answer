# lost-answer

English | [ภาษาไทย](README.th.md)

Your payment provider took the money, and the connection dropped before it could say so. What does your app do next?

`lost-answer` sits between your app and the provider and makes exactly that happen. Then it tells you whether the customer paid once, paid twice, or paid for an order your app thinks has failed. It works with any language and any HTTP provider that has a test mode, and needs no changes to your app beyond a base URL.

[![CI](https://github.com/nuttakulsv/lost-answer/actions/workflows/ci.yml/badge.svg)](https://github.com/nuttakulsv/lost-answer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

```console
$ lost-answer --target http://localhost:9000 -- npm run test:checkout

POST /charges
  1  answer lost  200  ch_1  no key
  2  answered     200  ch_2  no key
  => DONE TWICE       the customer paid twice. Retry with the same idempotency key.

1 operations, 1 unsafe
```

## Four common clients charge twice by default

I sent one charge through each client below and lost the first answer. None of them was told to retry a payment.

| Client, default settings                                                                    | Charges | What the app is told                   |
| ------------------------------------------------------------------------------------------- | ------: | -------------------------------------- |
| axios-retry                                                                                 |   **2** | success                                |
| PHP curl, on a reused connection                                                            |   **2** | success                                |
| Guzzle, on a reused connection                                                              |   **2** | success                                |
| Java `HttpURLConnection`                                                                    |   **2** | success                                |
| stripe-node                                                                                 |       1 | success                                |
| fetch, axios, got, ky, omise-node, Python requests, httpx, Go `net/http`, Java `HttpClient` |       1 | an error, although the money was taken |

libcurl assumes that a reused connection which dies without an answer was already closed, and sends the request again on a new one. Its log says `Connection died, retrying a fresh connect`. Often that is right. When it is wrong, there are two charges and one success.

The fix is the same everywhere: send an idempotency key that belongs to the order. With one, axios-retry and PHP curl still sent two requests, and the customer paid once. [All rows, versions and how to repeat it](survey/README.md).

This behaviour is [documented or was reported years ago](survey/README.md#none-of-this-is-a-new-discovery). It is easy to miss, because nothing looks wrong from inside the app.

## Install

Node 22 or newer.

```bash
npm i -D github:nuttakulsv/lost-answer
```

## Use it

Start your app with the provider's base URL pointing at the proxy, place an order, press Ctrl-C:

```bash
npx lost-answer --target https://api.stripe.com --port 4010
```

Or wrap a test. The command gets `LOST_ANSWER_URL`, and the exit code is 1 if anything was unsafe:

```bash
npx lost-answer --target http://localhost:9000 -- npm test
```

Or from a test in Node:

```ts
import { startLostAnswer } from 'lost-answer';

const provider = await startLostAnswer({ target: 'http://localhost:9000', times: 3 });
await placeOrder({ paymentUrl: provider.url });
await provider.close();
assert.equal(provider.report()[0].verdict, 'safe');
```

| Option                    | Meaning                                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--mode lose`             | The provider does the work, the answer is lost. The default                                                                                                 |
| `--mode late`             | The connection drops first, and the provider does the work `--delay` ms later (5000). Catches apps that ask "did it go through?" once, too early            |
| `--times 3`               | Lose this many answers in a row per order. Set it higher than your retry count to see what happens when retrying runs out                                   |
| `--only /charges`         | Leave other paths alone                                                                                                                                     |
| `--ref metadata.order_id` | Body field that identifies an order. Needed when a test places several orders with the same body. `--ref key` treats every idempotency key as its own order |
| `--settle 5000`           | Keep watching after the command ends, for background retries                                                                                                |
| `--json`                  | Report as JSON                                                                                                                                              |

## Verdicts

| Verdict            | The proxy saw                                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `safe`             | One result, and the app got to know it: a retry was answered, or the app looked the charge up after it had happened                                |
| `done-twice`       | Two results for one order. Two different `id`s from the provider count even if the key was the same, so a provider that ignores keys is caught too |
| `never-found-out`  | The provider did it, and the app stopped asking                                                                                                    |
| `nothing-happened` | The provider declined or was down, so there was nothing to lose                                                                                    |

## Why a new tool

[Toxiproxy](https://github.com/Shopify/toxiproxy) breaks connections at the TCP level and is the better choice for slow or broken networks in general. It does not know what a request is, so it cannot promise that the provider finished the work first, and it leaves the question "did my app survive that?" to you. lost-answer does one failure, at the one moment that costs money, and gives a verdict.

It grew out of [tradeoff-lab](https://github.com/nuttakulsv/tradeoff-lab), where this failure charged up to 336 customers without giving them an order. Run against the same two apps, with three answers lost per order, it called 3 of 3 orders `never-found-out` for the one that gives up and 3 of 3 `safe` for the one that retries later.

## What it cannot see

- **Webhooks.** An app that learns about the charge from a webhook is reported as `never-found-out`. If that is your design, check the order's final state in your own test.
- **What your app told the customer.** It sees the traffic, not the screen.
- **Whether two equal requests are two orders.** It assumes they are one until an answer gets through. Use `--ref` when they are not.
- Only `POST` requests are broken. HTTP/2 and streaming are not supported: requests and answers are held in memory.

**Never use it with real money.** It refuses requests with live Stripe and Omise keys, but it does not know every provider's key format.

## Development

```bash
npm ci
npm test
```

Article: [One charge became two, and nobody asked for a retry](docs/articles/curl-charged-twice.md) ([ภาษาไทย](docs/articles/curl-charged-twice.th.md)). [Design notes](docs/design.md) explain how verdicts are made and what was left out. MIT licensed.
