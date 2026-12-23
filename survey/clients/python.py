"""python clients/python.py <case> <base url> <warm>"""

import sys

name, base, warm = sys.argv[1:]
url = f"{base}/charges"
body = {"amount": 10000, "currency": "thb"}

if name == "requests":
    import requests

    client = requests.Session()
    get, pay = lambda: client.get(url), lambda: client.post(url, json=body)
elif name == "requests-retry":
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.util import Retry

    client = requests.Session()
    client.mount("http://", HTTPAdapter(max_retries=Retry(total=3, backoff_factor=0.1)))
    get, pay = lambda: client.get(url), lambda: client.post(url, json=body)
elif name == "requests-retry-all":
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.util import Retry

    client = requests.Session()
    retry = Retry(total=3, backoff_factor=0.1, allowed_methods=None)
    client.mount("http://", HTTPAdapter(max_retries=retry))
    get, pay = lambda: client.get(url), lambda: client.post(url, json=body)
elif name == "httpx":
    import httpx

    client = httpx.Client(transport=httpx.HTTPTransport(retries=3))
    get, pay = lambda: client.get(url), lambda: client.post(url, json=body)
elif name in ("stripe", "stripe-retry"):
    import stripe

    options = {"max_network_retries": 2} if name == "stripe-retry" else {}
    client = stripe.StripeClient("sk_test_survey", base_addresses={"api": base}, **options)
    get = lambda: client.v1.payment_intents.list()
    pay = lambda: client.v1.payment_intents.create(params=body)

if warm == "warm":
    get()
try:
    pay()
except Exception as err:
    print(type(err).__name__, str(err)[:150], file=sys.stderr)
