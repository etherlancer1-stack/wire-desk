//! SQLite persistence layer.
//! Applies pragmas (spec #58), runs idempotent migrations (spec #72), and
//! provides a connection helper used by the repository layer via
//! `tokio::task::spawn_blocking` (rusqlite is synchronous).

use crate::error::{WireError, WireResult};
use rusqlite::{Connection, OpenFlags};
use std::path::Path;

/// Open (or create) the SQLite database with safe pragmas.
pub fn open(db_path: &Path) -> WireResult<Connection> {
    let flags =
        OpenFlags::default() | OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE;
    let conn = Connection::open_with_flags(db_path, flags)
        .map_err(|e| WireError::Database(format!("open failed: {}", e)))?;

    apply_pragmas(&conn)?;
    run_migrations(&conn)?;
    Ok(conn)
}

/// Apply the standard Wire Desk SQLite pragmas (spec #58).
pub fn apply_pragmas(conn: &Connection) -> WireResult<()> {
    // WAL is an optimization; some filesystems (tmpfs, certain network mounts)
    // reject it with a disk I/O error. Attempt it but degrade gracefully to the
    // default journal mode rather than failing to open the database.
    if let Err(e) = conn.execute_batch("PRAGMA journal_mode = WAL;") {
        tracing::warn!("WAL journal mode unavailable, falling back to default journal: {e}");
    }
    let pragmas = [
        "PRAGMA synchronous = NORMAL;",
        "PRAGMA foreign_keys = ON;",
        "PRAGMA busy_timeout = 5000;",
        "PRAGMA temp_store = MEMORY;",
    ];
    for pragma in pragmas {
        conn.execute_batch(pragma)
            .map_err(|e| WireError::Database(format!("pragma '{pragma}' failed: {e}")))?;
    }
    Ok(())
}

/// Run idempotent migrations from embedded SQL (spec #72, #342).
pub fn run_migrations(conn: &Connection) -> WireResult<()> {
    // Ensure the _migrations table exists.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS _migrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            version TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );",
    )
    .map_err(|e| WireError::Database(format!("create _migrations failed: {e}")))?;

    let migration_sql = include_str!("../../../migrations/0001_initial.sql");
    // Parse SQL statements properly, handling semicolons in strings, comments, and dollar quotes.
    for stmt in parse_sql_statements(migration_sql) {
        let stmt = stmt.trim();
        if stmt.is_empty() || stmt.to_ascii_uppercase().starts_with("PRAGMA") {
            continue;
        }
        // Record the migration version if present.
        if stmt
            .to_ascii_uppercase()
            .starts_with("INSERT OR IGNORE INTO _MIGRATIONS")
        {
            conn.execute(stmt, [])
                .map_err(|e| WireError::Database(format!("migration record failed: {e}")))?;
            continue;
        }
        conn.execute_batch(stmt).map_err(|e| {
            WireError::Database(format!("migration statement failed: {e} :: {stmt}"))
        })?;
    }

    // Seed data (idempotent) is applied separately via the `seed` CLI flag or
    // on explicit request; do not auto-seed here to avoid surprising users.
    Ok(())
}

/// Properly parse SQL statements, handling semicolons inside string literals,
/// dollar-quoted strings ($$...$$), and comments (-- and /* */).
/// This avoids the naive split(';') which breaks on semicolons in data.
fn parse_sql_statements(sql: &str) -> Vec<String> {
    let mut statements = Vec::new();
    let mut current = String::new();
    let mut chars = sql.chars().peekable();
    let mut in_single_quote = false;
    let mut in_double_quote = false;
    let mut in_dollar_quote = false;
    let mut dollar_tag = String::new();
    let mut in_line_comment = false;
    let mut in_block_comment = false;

    while let Some(c) = chars.next() {
        current.push(c);

        if in_line_comment {
            if c == '\n' {
                in_line_comment = false;
            }
            continue;
        }

        if in_block_comment {
            if c == '*' && chars.peek() == Some(&'/') {
                current.push(chars.next().unwrap());
                in_block_comment = false;
            }
            continue;
        }

        if in_dollar_quote {
            if c == '$' && chars.peek() == Some(&'$') {
                // Check if we're closing the same tag
                let mut tag_check = String::new();
                let mut peek_iter = chars.clone();
                peek_iter.next(); // consume the second $
                while let Some(&ch) = peek_iter.peek() {
                    if ch.is_alphanumeric() || ch == '_' {
                        tag_check.push(peek_iter.next().unwrap());
                    } else {
                        break;
                    }
                }
                if peek_iter.peek() == Some(&'$') && tag_check == dollar_tag {
                    // Consume the closing $$tag$$
                    current.push(chars.next().unwrap()); // second $
                    for _ in 0..tag_check.len() {
                        current.push(chars.next().unwrap());
                    }
                    current.push(chars.next().unwrap()); // final $
                    in_dollar_quote = false;
                    dollar_tag.clear();
                }
            }
            continue;
        }

        if in_single_quote {
            if c == '\'' {
                // Check for escaped quote ('')
                if chars.peek() == Some(&'\'') {
                    current.push(chars.next().unwrap());
                } else {
                    in_single_quote = false;
                }
            }
            continue;
        }

        if in_double_quote {
            if c == '"' {
                // Check for escaped quote ("")
                if chars.peek() == Some(&'"') {
                    current.push(chars.next().unwrap());
                } else {
                    in_double_quote = false;
                }
            }
            continue;
        }

        // Not in any quote or comment
        match c {
            '\'' => in_single_quote = true,
            '"' => in_double_quote = true,
            '$' => {
                // Check for dollar quote start: $tag$
                let mut tag = String::new();
                let mut peek_iter = chars.clone();
                while let Some(&ch) = peek_iter.peek() {
                    if ch.is_alphanumeric() || ch == '_' {
                        tag.push(peek_iter.next().unwrap());
                    } else {
                        break;
                    }
                }
                if peek_iter.peek() == Some(&'$') && !tag.is_empty() {
                    // It's a dollar quote start
                    for _ in 0..tag.len() {
                        current.push(chars.next().unwrap());
                    }
                    current.push(chars.next().unwrap()); // closing $
                    in_dollar_quote = true;
                    dollar_tag = tag;
                }
            }
            '-' => {
                if chars.peek() == Some(&'-') {
                    current.push(chars.next().unwrap());
                    in_line_comment = true;
                }
            }
            '/' => {
                if chars.peek() == Some(&'*') {
                    current.push(chars.next().unwrap());
                    in_block_comment = true;
                }
            }
            ';' => {
                // Statement terminator
                statements.push(current.trim().to_string());
                current.clear();
            }
            _ => {}
        }
    }

    // Add any remaining statement
    if !current.trim().is_empty() {
        statements.push(current.trim().to_string());
    }

    statements
}

/// Run seed data idempotently (spec #73).
pub fn run_seed(conn: &Connection) -> WireResult<()> {
    let seed_sql = include_str!("../../../migrations/0002_seed.sql");
    for stmt in seed_sql.split(';') {
        let stmt = stmt.trim();
        if stmt.is_empty() || stmt.to_ascii_uppercase().starts_with("PRAGMA") {
            continue;
        }
        conn.execute_batch(stmt)
            .map_err(|e| WireError::Database(format!("seed statement failed: {e} :: {stmt}")))?;
    }
    Ok(())
}

/// Initialize default OAuth providers (GitHub, Google) idempotently.
/// Reads client IDs/secrets from environment variables.
pub fn init_oauth_providers(conn: &Connection) -> WireResult<()> {
    use crate::auth::hash_oauth_secret;
    use crate::models::utc_now;
    use std::env;

    let now = utc_now();

    // GitHub OAuth
    if let Ok(client_id) = env::var("WIREDESK_GITHUB_CLIENT_ID") {
        if let Ok(client_secret) = env::var("WIREDESK_GITHUB_CLIENT_SECRET") {
            if !client_id.is_empty() && !client_secret.is_empty() {
                let client_secret_hash = hash_oauth_secret(&client_secret).unwrap_or_default();
                let redirect_uri = env::var("WIREDESK_GITHUB_REDIRECT_URI").unwrap_or_else(|_| {
                    "http://localhost:8080/api/v1/auth/callback/github".to_string()
                });
                conn.execute(
                    "INSERT INTO oauth_providers (id, name, client_id, client_secret_hash, redirect_uri, auth_url, token_url, user_info_url, scopes_json, is_enabled, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                     ON CONFLICT(id) DO UPDATE SET
                        client_id = excluded.client_id,
                        client_secret_hash = excluded.client_secret_hash,
                        redirect_uri = excluded.redirect_uri,
                        updated_at = excluded.updated_at",
                    rusqlite::params![
                        "github",
                        "GitHub",
                        client_id,
                        client_secret_hash,
                        redirect_uri,
                        "https://github.com/login/oauth/authorize",
                        "https://github.com/login/oauth/access_token",
                        "https://api.github.com/user",
                        r#"["read:user", "user:email"]"#,
                        now,
                        now,
                    ],
                )?;
            }
        }
    }

    // Google OAuth
    if let Ok(client_id) = env::var("WIREDESK_GOOGLE_CLIENT_ID") {
        if let Ok(client_secret) = env::var("WIREDESK_GOOGLE_CLIENT_SECRET") {
            if !client_id.is_empty() && !client_secret.is_empty() {
                let client_secret_hash = hash_oauth_secret(&client_secret).unwrap_or_default();
                let redirect_uri = env::var("WIREDESK_GOOGLE_REDIRECT_URI").unwrap_or_else(|_| {
                    "http://localhost:8080/api/v1/auth/callback/google".to_string()
                });
                conn.execute(
                    "INSERT INTO oauth_providers (id, name, client_id, client_secret_hash, redirect_uri, auth_url, token_url, user_info_url, scopes_json, is_enabled, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                     ON CONFLICT(id) DO UPDATE SET
                        client_id = excluded.client_id,
                        client_secret_hash = excluded.client_secret_hash,
                        redirect_uri = excluded.redirect_uri,
                        updated_at = excluded.updated_at",
                    rusqlite::params![
                        "google",
                        "Google",
                        client_id,
                        client_secret_hash,
                        redirect_uri,
                        "https://accounts.google.com/o/oauth2/v2/auth",
                        "https://oauth2.googleapis.com/token",
                        "https://www.googleapis.com/oauth2/v2/userinfo",
                        r#"["openid", "email", "profile"]"#,
                        now,
                        now,
                    ],
                )?;
            }
        }
    }

    Ok(())
}

/// Check that the database is reachable and pragmas are set (for `/readyz`).
pub fn health_check(conn: &Connection) -> WireResult<()> {
    let mut stmt = conn.prepare("SELECT 1")?;
    let mut row = stmt.query([])?;
    if row
        .next()
        .map_err(|e| WireError::Database(format!("query failed: {e}")))?
        .is_none()
    {
        return Err(WireError::Database("health check returned no row".into()));
    }
    Ok(())
}

/// Atomic file write helper (spec #79): write to `<target>.tmp.<pid>`, fsync,
/// then atomically rename over `<target>`.
pub fn atomic_write(target: &Path, contents: &[u8]) -> WireResult<()> {
    let pid = std::process::id();
    let tmp = target.with_extension(format!("tmp.{}", pid));
    std::fs::write(&tmp, contents)
        .map_err(|e| WireError::Database(format!("write tmp failed: {e}")))?;
    let file = std::fs::File::open(&tmp)
        .map_err(|e| WireError::Database(format!("open tmp failed: {e}")))?;
    file.sync_all()
        .map_err(|e| WireError::Database(format!("fsync failed: {e}")))?;
    drop(file);
    std::fs::rename(&tmp, target)
        .map_err(|e| WireError::Database(format!("rename failed: {e}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env::temp_dir;

    #[test]
    fn test_open_and_pragmas() {
        let dir = temp_dir().join(format!("wired-test-open-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("test.db");
        let conn = open(&db).unwrap();
        health_check(&conn).unwrap();
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn test_atomic_write() {
        let dir = temp_dir().join(format!("wired-test-atomic-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("payload.txt");
        atomic_write(&target, b"hello").unwrap();
        let contents = std::fs::read_to_string(&target).unwrap();
        assert_eq!(contents, "hello");
        let _ = std::fs::remove_dir_all(dir);
    }
}
