# norma (in-repo copy)

This directory is a copy of the norma agent SDK, kept in the repository so the
build does not depend on an external module host.

| | |
|---|---|
| Module path | `github.com/Autumn-27/norma` |
| Copied from | `github.com/BaaRai/Norma` |
| Version | `v0.4.13` |
| Module hash (go.sum `h1:`) | `jKxJ3gN0ZbHz41tlLAirCQDWo4tR3x3vkNt0xfdijnk=` |
| License | Apache-2.0, see `LICENSE` |

`go.mod` at the repository root points the module path at this directory with a
`replace` directive.

## Changes from the copied release

- `gofmt` applied to four files (formatting only): `harness/timeout_settle_test.go`,
  `skill/mcps_test.go`, `tool/shell_session.go`, `tool/task.go`.
- `noa/config.go`: nudge pacing defaults changed so the growth unit scales with
  the window below 125k tokens (`GrowthRatio` 0.05 to 0.4, `GrowthFloor` 50,000
  to 5,000, `MinGrowthFloor` 20,000 to 5,000). Windows of 125k and up resolve to
  the same 50,000 unit and 22,500 cadence step as before. This makes the two
  failing tests in `noa/pacing_test.go` pass; `noa/config_test.go` pins the new
  values.
- `llm/retry_config_test.go`: `TestDoStreamHonorsConfiguredRetries` sets
  `HTTPClient`, which it left nil and dereferenced.
- This file added.

## Updating

Replace the contents of this directory with the new release, run `gofmt -w`,
update the version and hash above, then run `go mod tidy` and the test suite
from the repository root. List any local patch in the section above.
