package enrich

import (
	"os"
	"testing"

	"github.com/utkarshkus/umbra/db"
)

func TestMain(m *testing.M) {
	db.SuffixTestDatabase("enrich")
	os.Exit(m.Run())
}
