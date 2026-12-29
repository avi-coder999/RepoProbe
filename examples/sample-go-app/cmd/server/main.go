package main

import (
	"fmt"

	"github.com/repoprobe/sample-go-app/internal/orders"
	"github.com/repoprobe/sample-go-app/internal/util"
)

func main() {
	id := util.FormatID("ord", 42)
	fmt.Println(orders.PlaceOrder(id))
}
