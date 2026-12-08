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
- This file added.

## Updating

Replace the contents of this directory with the new release, run `gofmt -w`,
update the version and hash above, then run `go mod tidy` and the test suite
from the repository root. List any local patch in the section above.
