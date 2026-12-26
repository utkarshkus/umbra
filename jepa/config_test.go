package jepa

import (
	"testing"
	"time"
)

func setEnv(t *testing.T, kv map[string]string) {
	t.Helper()
	for _, name := range []string{
		"UMBRA_JEPA_MODE", "UMBRA_JEPA_URL", "UMBRA_JEPA_TOKEN", "UMBRA_JEPA_RECORD",
		"UMBRA_JEPA_TIMEOUT", "UMBRA_JEPA_TAU_SURPRISE", "UMBRA_JEPA_TAU_UNCERTAIN",
	} {
		t.Setenv(name, kv[name])
	}
}

func TestFromEnvDefaultsToOff(t *testing.T) {
	setEnv(t, nil)
	c, err := FromEnv()
	want := Config{Mode: ModeOff, Timeout: 200 * time.Millisecond, TauSurprise: 1, TauUncertain: 0.5}
	if err != nil || c != want || c.Enabled() {
		t.Fatalf("FromEnv() = %+v, %v", c, err)
	}
}

func TestFromEnvOffRecordingRequiresExplicitOptIn(t *testing.T) {
	setEnv(t, map[string]string{"UMBRA_JEPA_MODE": ModeOff})
	if c, err := FromEnv(); err != nil || c.Record || c.Enabled() {
		t.Fatalf("mode=off without UMBRA_JEPA_RECORD: %+v, %v; want recording off", c, err)
	}
	setEnv(t, map[string]string{"UMBRA_JEPA_MODE": ModeOff, "UMBRA_JEPA_RECORD": "false"})
	if c, err := FromEnv(); err != nil || c.Record || c.Enabled() {
		t.Fatalf("mode=off with record=false: %+v, %v; want recording off", c, err)
	}
	setEnv(t, map[string]string{"UMBRA_JEPA_MODE": ModeOff, "UMBRA_JEPA_RECORD": "true"})
	if c, err := FromEnv(); err != nil || !c.Record || !c.Enabled() {
		t.Fatalf("mode=off with explicit record=true: %+v, %v; want recording on", c, err)
	}
}

func TestFromEnvReadsEveryVariable(t *testing.T) {
	setEnv(t, map[string]string{
		"UMBRA_JEPA_MODE": " Active ", "UMBRA_JEPA_URL": "http://jepa:8790", "UMBRA_JEPA_TOKEN": testToken,
		"UMBRA_JEPA_RECORD": "true", "UMBRA_JEPA_TIMEOUT": "40ms",
		"UMBRA_JEPA_TAU_SURPRISE": "1.5", "UMBRA_JEPA_TAU_UNCERTAIN": "0.25",
	})
	c, err := FromEnv()
	want := Config{
		Mode: ModeActive, URL: "http://jepa:8790", Token: testToken, Record: true,
		Timeout: 40 * time.Millisecond, TauSurprise: 1.5, TauUncertain: 0.25,
	}
	if err != nil || c != want || !c.Enabled() {
		t.Fatalf("FromEnv() = %+v, %v", c, err)
	}
	// Recording alone is enough to start the engine, without any service.
	setEnv(t, map[string]string{"UMBRA_JEPA_RECORD": "1"})
	if c, err := FromEnv(); err != nil || c.Mode != ModeOff || !c.Record || !c.Enabled() {
		t.Fatalf("recording alone: %+v, %v", c, err)
	}
}

func TestFromEnvRefusesWhatItCannotRead(t *testing.T) {
	for name, env := range map[string]map[string]string{
		"unknown mode":           {"UMBRA_JEPA_MODE": "on"},
		"shadow without address": {"UMBRA_JEPA_MODE": "shadow", "UMBRA_JEPA_TOKEN": testToken},
		"active without token":   {"UMBRA_JEPA_MODE": "active", "UMBRA_JEPA_URL": "http://jepa:8790"},
		"address with a path":    {"UMBRA_JEPA_MODE": "shadow", "UMBRA_JEPA_URL": "http://jepa:8790/v1", "UMBRA_JEPA_TOKEN": testToken},
		"command as the token":   {"UMBRA_JEPA_MODE": "shadow", "UMBRA_JEPA_URL": "http://jepa:8790", "UMBRA_JEPA_TOKEN": "$(openssl rand -hex 32)"},
		"variable as the token":  {"UMBRA_JEPA_TOKEN": "${UMBRA_JEPA_TOKEN_FROM_A_VAULT}"},
		"record":                 {"UMBRA_JEPA_RECORD": "sometimes"},
		"timeout":                {"UMBRA_JEPA_TIMEOUT": "fast"},
		"timeout too long":       {"UMBRA_JEPA_TIMEOUT": "5s"},
		"timeout too short":      {"UMBRA_JEPA_TIMEOUT": "10us"},
		"threshold":              {"UMBRA_JEPA_TAU_SURPRISE": "high"},
		"negative threshold":     {"UMBRA_JEPA_TAU_UNCERTAIN": "-1"},
		"zero threshold":         {"UMBRA_JEPA_TAU_SURPRISE": "0"},
	} {
		setEnv(t, env)
		if c, err := FromEnv(); err == nil {
			t.Errorf("%s: accepted as %+v", name, c)
		}
	}
}
