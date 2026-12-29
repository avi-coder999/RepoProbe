package orders

import "github.com/repoprobe/sample-go-app/internal/payments"

// PlaceOrder creates an order and initiates payment capture.
func PlaceOrder(id string) string {
	return payments.Charge(id, 100)
}

// LookupStatus returns a placeholder order state.
func LookupStatus(id string) string {
	return "paid:" + id
}
