<?php
// php clients/php.php <case> <base url> <warm>
[, $name, $base, $warm] = $argv;
$url = "$base/charges";
$body = '{"amount":10000}';

if ($name === 'guzzle') {
    require __DIR__ . '/guzzle/vendor/autoload.php';
    $client = new GuzzleHttp\Client();
    try {
        if ($warm === 'warm') {
            $client->get($url);
        }
        $client->post($url, ['body' => $body]);
    } catch (GuzzleHttp\Exception\TransferException $e) {
        fwrite(STDERR, $e->getMessage() . "\n");
    }
    exit;
}

$ch = curl_init($url);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
if (getenv('CURL_LOG')) {
    curl_setopt($ch, CURLOPT_VERBOSE, true);
}
if ($warm === 'warm') {
    curl_exec($ch);
}
curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
if ($name === 'curl-key') {
    curl_setopt($ch, CURLOPT_HTTPHEADER, ['Idempotency-Key: order-1']);
}
if ($name === 'curl-fresh') {
    curl_setopt($ch, CURLOPT_FRESH_CONNECT, true);
}
if (curl_exec($ch) === false) {
    fwrite(STDERR, curl_error($ch) . "\n");
}
