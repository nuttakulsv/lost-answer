# One charge became two, and nobody asked for a retry

[ภาษาไทย](curl-charged-twice.th.md)

This PHP can charge a customer twice. No line in it asks for a retry.

```php
$client = new GuzzleHttp\Client();
$client->get("$base/charges");
$client->post("$base/charges", ['body' => $body]);
```

`post` returns a success. No exception, no warning. The payment provider has two charges.

## When it happens

1. The app calls the API once, and the connection is kept for later.
2. It sends the charge over that same connection.
3. The provider takes the money. The connection dies before the answer gets back.
4. libcurl sends the charge again on a new connection, and this time the answer arrives.

curl's own log says so:

```text
* Reusing existing http: connection with host 127.0.0.1
> POST /charges HTTP/1.1
* upload completely sent off: 16 bytes
* Connection died, retrying a fresh connect (retry count: 1)
> POST /charges HTTP/1.1
< HTTP/1.1 200 OK
```

## Why curl does this

Servers close idle connections all the time. Sometimes that happens just as the app picks one up. Then the request never reached anyone, and sending it again is right. It saves every app from random errors.

From the client's side, two different events look exactly the same:

- the server had already closed the connection, and never saw the request
- the server did the work, and the answer was lost

curl assumes the first. It usually is. When it is not, and the request was a charge, the customer pays for the guess.

## Not only curl

I lost the first answer for a list of common clients. With default settings, these made two charges and reported success:

| Client                   | When                                                                |
| ------------------------ | ------------------------------------------------------------------- |
| PHP curl, Guzzle         | on a reused connection                                              |
| Java `HttpURLConnection` | always                                                              |
| axios-retry              | always, because its default retries network errors for every method |

Go does something smarter. It resends on a reused connection only if the request has an `Idempotency-Key` header, so it retries exactly when a retry is harmless. [The full table](../../survey/README.md) has the rest.

None of this is a secret. Someone reported it to [axios-retry in 2018](https://github.com/softonic/axios-retry/issues/66), and in 2009 someone asked [on curl's mailing list](https://curl.se/mail/lib-2009-12/0188.html) how to turn it off for "a request that can not be received by the server twice".

axios-retry stopped being maintained in November 2026. If you are replacing it: retry-axios left the `POST` alone by default. p-retry repeats whatever you wrap in it, charges included.

## The fix

Send a key that belongs to the order, every time:

```php
$client->post("$base/charges", [
    'headers' => ['Idempotency-Key' => $order->id],
    'body' => $body,
]);
```

curl still sends two requests. The provider recognises the key and returns the first charge. In my test, two charges became one.

`CURLOPT_FRESH_CONNECT` stops the resend too, but then the app gets an error for a charge that may have gone through. The problem has moved, not gone, and every request now opens a new connection.

Check that your provider supports the header, and for how long it remembers a key. A provider that does not know the header ignores it, and the customer still pays twice.

## What I have not shown

- The provider in the test is a fake. I have not tried this against the real Stripe or Omise.
- I tested HTTP/1.1 with connections that close normally. Timeouts and HTTP/2 may differ.
- I do not know how often this happens in production. I only know that when it does, the app sees nothing unusual.

## Try it on your app

```bash
npm i -D github:nuttakulsv/lost-answer
npx lost-answer --target http://localhost:9000 --port 4010
```

Point your app's provider URL at `http://127.0.0.1:4010`, place one order, and press Ctrl-C.
