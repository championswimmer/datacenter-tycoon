// Package migrations embeds the SQL migrations and the Drizzle journal. Applied
// migrations are tracked by file name: never edit one, add a new NNN_*.sql.
package migrations

import "embed"

// FS contains the legacy baseline *.sql files at its root and the Drizzle
// journal at drizzle/meta/_journal.json.
//
//go:embed *.sql drizzle/meta/_journal.json
var FS embed.FS
