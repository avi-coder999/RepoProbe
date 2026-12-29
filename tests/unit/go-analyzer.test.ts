import { describe, expect, it } from 'vitest';
import { analyzeGo } from '../../src/core/analyzers/go.js';

describe('Go analyzer', () => {
  it('parses grouped/single imports, raw strings, exported symbols, and ignores comments', () => {
    const code = `
package orders

// import "fake/comment/pkg"
import (
\t"fmt"
\tpay "github.com/acme/app/internal/payments"
\t_ "net/http/pprof"
)

const rawSample = \`
import "fake/raw/pkg"
\`

// Order represents a customer order.
type Order struct {
\tID string
}

func helper() string {
\treturn rawSample
}

func PlaceOrder(id string) string {
\tif id == "" || len(id) < 2 {
\t\treturn helper()
\t}
\treturn fmt.Sprint(pay.Charge(id))
}
`;
    const parsed = analyzeGo('internal/orders/orders.go', code);
    expect(parsed.packageName).toBe('orders');
    expect(parsed.imports.map((i) => i.source)).toEqual([
      'fmt',
      'github.com/acme/app/internal/payments',
      'net/http/pprof',
    ]);
    expect(parsed.exports.map((e) => e.name)).toContain('PlaceOrder');
    expect(parsed.exports.map((e) => e.name)).toContain('Order');
    expect(parsed.exports.map((e) => e.name)).not.toContain('helper');
    expect(parsed.isEntrypointHint).toBe(false);
    expect(parsed.memberAccesses).toContain('pay.Charge');
  });
});
