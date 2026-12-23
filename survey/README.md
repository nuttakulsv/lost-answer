# What HTTP clients do when the answer is lost

One charge per client. The provider takes the money, the connection closes before the answer, and later attempts work. The provider is [a small fake](../test/provider.ts) that honours idempotency keys.

"New" is the first request of a program. "Reused" sends a GET over the same connection first, as an app with a connection pool or a keep-alive handle does. "Any" means both gave the same result.

| Client                                               | Connection | Requests sent | Same key | Charges | Verdict         |
| ---------------------------------------------------- | ---------- | ------------: | -------- | ------: | --------------- |
| Node fetch                                           | any        |             1 | no key   |       1 | never-found-out |
| axios                                                | any        |             1 | no key   |       1 | never-found-out |
| axios-retry, defaults                                | any        |             2 | no key   |       2 | done-twice      |
| axios-retry, Idempotency-Key set                     | any        |             2 | yes      |       1 | safe            |
| retry-axios, defaults                                | any        |             1 | no key   |       1 | never-found-out |
| p-retry around axios.post                            | any        |             2 | no key   |       2 | done-twice      |
| got                                                  | any        |             1 | no key   |       1 | never-found-out |
| got, POST added to retry.methods                     | any        |             2 | no key   |       2 | done-twice      |
| ky                                                   | any        |             1 | no key   |       1 | never-found-out |
| ky, POST added to retry.methods                      | any        |             2 | no key   |       2 | done-twice      |
| undici RetryAgent                                    | any        |             1 | no key   |       1 | never-found-out |
| stripe-node                                          | any        |             2 | yes      |       1 | safe            |
| omise-node                                           | any        |             1 | no key   |       1 | never-found-out |
| Python requests                                      | any        |             1 | no key   |       1 | never-found-out |
| requests + urllib3 Retry                             | any        |             1 | no key   |       1 | never-found-out |
| requests + Retry(allowed_methods=None)               | any        |             2 | no key   |       2 | done-twice      |
| httpx, retries=3                                     | any        |             1 | no key   |       1 | never-found-out |
| stripe-python                                        | any        |             1 | yes      |       1 | never-found-out |
| stripe-python, max_network_retries=2                 | any        |             2 | yes      |       1 | safe            |
| Go net/http                                          | any        |             1 | no key   |       1 | never-found-out |
| Go net/http, Idempotency-Key set                     | new        |             1 | yes      |       1 | never-found-out |
| Go net/http, Idempotency-Key set                     | reused     |             2 | yes      |       1 | safe            |
| PHP curl                                             | new        |             1 | no key   |       1 | never-found-out |
| PHP curl                                             | reused     |             2 | no key   |       2 | done-twice      |
| PHP curl, Idempotency-Key set                        | new        |             1 | yes      |       1 | never-found-out |
| PHP curl, Idempotency-Key set                        | reused     |             2 | yes      |       1 | safe            |
| PHP curl, CURLOPT_FRESH_CONNECT                      | any        |             1 | no key   |       1 | never-found-out |
| Guzzle                                               | new        |             1 | no key   |       1 | never-found-out |
| Guzzle                                               | reused     |             2 | no key   |       2 | done-twice      |
| Java HttpClient                                      | any        |             1 | no key   |       1 | never-found-out |
| Java HttpURLConnection                               | any        |             2 | no key   |       2 | done-twice      |
| Java HttpURLConnection, sun.net.http.retryPost=false | any        |             1 | no key   |       1 | never-found-out |

Measured on 23 December 2026 on macOS with Node 24.22, PHP 8.6.0 (libcurl 8.23.0), Python 3.15.3, Go 1.27.5 and OpenJDK 21. Package versions are in the lock files and [requirements.txt](requirements.txt). A run on GitHub's Ubuntu machine the same day, with PHP 8.5.4 and libcurl 8.18.0, gave the same result for the 29 rows that existed then. retry-axios, p-retry and Java's `retryPost` were added later and ran on macOS only.

## Reading it

- `never-found-out` is not a bug in the client. It reports an error, and the error is honest: nobody knows. The bug comes later, when the app turns that error into "payment failed".
- `done-twice` with "success" is worse. The app has no sign that anything happened.
- axios-retry's default condition retries network errors for every method, `POST` included. It is no longer maintained, so this will not change. Of the replacements its README names, retry-axios left the `POST` alone, got and ky do unless told otherwise, and p-retry repeats whatever you put in it.
- libcurl resends on a reused connection that died without an answer. PHP's curl extension and Guzzle inherit that. `CURLOPT_FRESH_CONNECT` avoids the reuse. An idempotency key avoids the double charge.
- Java's old `HttpURLConnection` resends a `POST` once. `-Dsun.net.http.retryPost=false` turns that off. The newer `HttpClient` does not do it.
- Go resends on a reused connection only if the request has an `Idempotency-Key` header, so the retry is safe exactly when it happens.
- stripe-node adds a key to every `POST` and retried by default. stripe-python 17.2.0 added the key too, but retried only after setting `max_network_retries`.

## None of this is a new discovery

The behaviour has been known for years. This survey puts it in one table and lets you repeat it.

- axios-retry: [issue 66](https://github.com/softonic/axios-retry/issues/66) described duplicated entries from retried `POST`s in 2018. The README documents the default.
- libcurl: resending on a dead reused connection is on purpose, and the reason is [in the source](https://github.com/curl/curl/blob/curl-8_23_0/lib/transfer.c). In 2009 someone [asked for a way to turn it off](https://curl.se/mail/lib-2009-12/0188.html) because of "a request that can not be received by the server twice".
- Java: the `sun.net.http.retryPost` property turns it off.

## Limits

- Plain HTTP/1.1 and a connection that is closed cleanly. Timeouts, resets and HTTP/2 may behave differently.
- omise-node has no port setting, so the survey adds the port to its requests. Nothing else is changed.
- What the real Stripe and Omise do with a repeated key is not tested here.

## Repeat it

Needs Node 24, Python 3, PHP with curl, Composer, Go and a JDK.

```bash
cd survey
npm run setup
npm start          # VERBOSE=1 also prints what each client said
```
