// go run main.go <case> <base url> <warm>
package main

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
)

func main() {
	name, base, warm := os.Args[1], os.Args[2], os.Args[3]
	if warm == "warm" {
		res, err := http.Get(base + "/charges")
		if err != nil {
			panic(err)
		}
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
	}
	req, _ := http.NewRequest("POST", base+"/charges", strings.NewReader(`{"amount":10000}`))
	if name == "net-http-key" {
		req.Header.Set("Idempotency-Key", "order-1")
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return
	}
	res.Body.Close()
}
