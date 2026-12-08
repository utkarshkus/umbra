package server

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"
)

// GHSA-m27c: the panel's test endpoint dispatches outside the agent hook. A rule
// that stops a worker's command, script or request must stop the test too, and
// the decision must be written to the intercept audit.
func TestCustomToolTestEndpointAppliesRules(t *testing.T) {
	g := newGateServer(t)
	marker := fmt.Sprintf("panel-test-marker-%d", time.Now().UnixNano())
	rule, err := g.m.pg.CreateInterceptRule("test-endpoint deny", "tool_input", "string", marker, "deny",
		"the test endpoint is forbidden", 50, true, true, 60, "deny")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = g.m.pg.DeleteInterceptRule(rule.ID) })
	g.m.interceptor.Invalidate()

	calls := []struct{ name, kind, exec string }{
		{"command", "command", `{"command":"echo ` + marker + `"}`},
		{"script", "script", `{"code":"print('` + marker + `')"}`},
		{"http", "http", `{"url":"http://127.0.0.1:1/` + marker + `"}`},
	}
	for _, c := range calls {
		code, out := g.do(t, "POST", "/api/tools/custom/test", fmt.Sprintf(`{"kind":%q,"exec":%s}`, c.kind, c.exec))
		if code != 200 || out["is_error"] != true || !strings.Contains(fmt.Sprint(out["output"]), "the test endpoint is forbidden") {
			t.Errorf("%s: %d %v, want the rule's refusal", c.name, code, out)
		}
	}

	// The deny is an audit entry, keyed to the rendered command the endpoint
	// refused.
	var status, source, reason string
	err = g.m.pg.QueryRow(`
SELECT status, decision_source, reason FROM intercept_pending
WHERE tool_name='test' AND tool_input->>'command' = $1`, "echo "+marker).Scan(&status, &source, &reason)
	if err != nil {
		t.Fatalf("the denied test call left no audit row: %v", err)
	}
	if status != "denied" || source != "rule" || reason != "the test endpoint is forbidden" {
		t.Errorf("audit row = %q/%q/%q, want denied/rule/the rule message", status, source, reason)
	}

	// A call no rule matches still runs: the endpoint is not blocked wholesale.
	code, out := g.do(t, "POST", "/api/tools/custom/test",
		`{"kind":"command","exec":{"command":"echo allowed-marker"}}`)
	if code != 200 || out["is_error"] != false || !strings.Contains(fmt.Sprint(out["output"]), "allowed-marker") {
		t.Fatalf("allowed call: %d %v", code, out)
	}
}

// F11 (#124): a custom command tool runs its rendered command through bash, so
// that command must clear the same built-in deny floor the agent's own Bash
// commands do. The pre-tool hook saw the tool's parameters, not the command the
// template renders from them, so the floor is re-applied to the rendered command
// inside runCommandTool via builtinDenyRenderedCommand.
func TestCustomCommandToolHitsBuiltinDenyFloor(t *testing.T) {
	g := newGateServer(t)
	marker := fmt.Sprintf("fix11-floor-marker-%d", time.Now().UnixNano())
	rule, err := g.m.pg.CreateInterceptRule("[built-in] fix11 floor", "tool_input", "string", marker, "deny",
		"blocked by the built-in floor", 90, true, false, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = g.m.pg.DeleteInterceptRule(rule.ID) })
	g.m.interceptor.Invalidate()

	// A rendered command carrying the marker is refused by the floor.
	if msg, blocked := g.s.builtinDenyRenderedCommand(context.Background(), "echo "+marker); !blocked ||
		!strings.Contains(msg, "blocked by the built-in floor") {
		t.Fatalf("built-in floor did not block the rendered command: blocked=%v msg=%q", blocked, msg)
	}
	// A command the floor does not name still runs.
	if _, blocked := g.s.builtinDenyRenderedCommand(context.Background(), "echo clean"); blocked {
		t.Fatalf("built-in floor blocked a clean command")
	}
}
