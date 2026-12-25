package agent

import (
	"database/sql"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/utkarshkus/umbra/db"
)

// Per-test database isolation.
//
// The agent suite shares one package database (see TestMain / SuffixTestDatabase),
// so rows one test wrote used to be visible to later tests, making the suite
// order-sensitive. testDB now gives each test its own freshly migrated+seeded
// PostgreSQL schema and drops it on cleanup. Connections are pinned to the schema
// with the libpq `options` runtime parameter; db.Open re-runs migrations (which
// re-seed through their ON CONFLICT inserts) whenever the DSN is not the bare
// suffixed test DSN, so every schema starts from the exact seeded baseline.
//
// The schema is cached per *testing.T: all testDB calls within one test (a body
// call plus the one inside newHookReachFixture, for example) share a schema and
// therefore one database, while different tests — and different subtests — get
// different schemas.
var (
	isoAdminOnce sync.Once
	isoAdmin     *sql.DB
	isoAdminErr  error
	isoCounter   atomic.Int64

	isoMu      sync.Mutex
	isoSchemas = map[*testing.T]string{}
)

// isoSchemaDSN pins pgx connections to schema via `-c search_path=<schema>`.
func isoSchemaDSN(base, schema string) string {
	sep := "?"
	if strings.Contains(base, "?") {
		sep = "&"
	}
	return base + sep + "options=-c%20search_path%3D" + schema
}

func isoAdminConn(t *testing.T, base string) *sql.DB {
	t.Helper()
	isoAdminOnce.Do(func() {
		isoAdmin, isoAdminErr = sql.Open("pgx", base)
		if isoAdminErr == nil {
			isoAdminErr = isoAdmin.Ping()
		}
	})
	if isoAdminErr != nil {
		db.SkipPGUnavailable(t, isoAdminErr)
	}
	return isoAdmin
}

// testSchema returns the schema name for t, creating it (and scheduling its drop)
// on first use so repeated testDB calls in the same test share one database.
func testSchema(t *testing.T, admin *sql.DB) string {
	t.Helper()
	isoMu.Lock()
	defer isoMu.Unlock()
	if s, ok := isoSchemas[t]; ok {
		return s
	}
	schema := fmt.Sprintf("test_iso_%d", isoCounter.Add(1))
	if _, err := admin.Exec("DROP SCHEMA IF EXISTS " + schema + " CASCADE"); err != nil {
		t.Fatalf("reset test schema: %v", err)
	}
	if _, err := admin.Exec("CREATE SCHEMA " + schema); err != nil {
		t.Fatalf("create test schema: %v", err)
	}
	isoSchemas[t] = schema
	t.Cleanup(func() {
		isoMu.Lock()
		delete(isoSchemas, t)
		isoMu.Unlock()
		_, _ = admin.Exec("DROP SCHEMA IF EXISTS " + schema + " CASCADE")
	})
	return schema
}
