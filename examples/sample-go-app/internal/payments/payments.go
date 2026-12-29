package payments

import "github.com/repoprobe/sample-go-app/internal/orders"

// Charge simulates charging a customer for an order.
func Charge(orderID string, cents int) string {
	if cents <= 0 {
		return orders.LookupStatus(orderID)
	}
	return "charged:" + orderID
}
