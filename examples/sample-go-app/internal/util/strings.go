package util

import "fmt"

// FormatID builds a normalized entity identifier.
func FormatID(prefix string, num int) string {
	return fmt.Sprintf("%s_%d", prefix, num)
}

// UnusedHelper is intentionally unreferenced across the module.
func UnusedHelper(val string) string {
	return "unused:" + val
}
