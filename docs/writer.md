# TLDR Postgres writer

`writer.py` publishes an explicitly prepared UTF-8 JSON file. It does not parse cron Markdown or generate/research stories. The file is the **complete** edition: omitted optional fields become SQL NULL; story order is the array order; existing stories beyond the new length are deleted. An empty edition is rejected. Review the whole JSON before publishing an existing date. No frontend, schema, grants or cron changes are performed.

## Input

```json
{
  "edition_date": "2026-12-31",
  "title": "Tech TL;DR",
  "coverage_note": "Last 24 hours, through 8 a.m. IST",
  "source_run_at": "2026-12-31T08:00:00+05:30",
  "stories": [
    {
      "headline": "A headline",
      "summary": "A concise factual summary.",
      "source_links": [{"label": "Publisher", "url": "https://example.org/article"}],
      "action_note": "Optional action",
      "image_url": "https://example.org/image.png",
      "image_alt": "Description of the image"
    }
  ]
}
```

`edition_date`, `title`, `stories`, each story's `headline`, `summary`, and at least one source with nonempty `label` and `url` are required. Other fields may be absent or null. An image requires both an HTTPS URL and nonempty alt text. URLs must be absolute HTTPS without credentials or whitespace. Validation is syntactic only: it does not fetch, confirm content, image type, licensing, availability, or source reliability. Timestamp requires an explicit timezone. Unknown fields are rejected to catch misspellings. No source or briefing content is changed automatically.

## Commands

From `C:\Users\konar\projects\tldr`:

```bat
python writer.py briefing.json --check
python writer.py briefing.json --psql "C:\Program Files\PostgreSQL\17\bin\psql.exe"
python -m unittest discover -s tests -p "writer*.py" -v
```

Omit `--psql` when `psql` is on PATH. `--check` never reads credentials or connects. Publishing requires Python 3.9+ and PostgreSQL `psql`; no Python packages. Uses `DATABASE_URL` from the process environment, else the project's ignored `.env` (or `--env-file PATH`). Use a single-host `postgresql://`/`postgres://` URI with a 1–63 character database name containing only ASCII letters, digits, `_`, `-` or `.`. Supported URI query options are `sslmode`, `channel_binding`, and `sslrootcert`; unsupported or duplicate options fail closed. TLS defaults to `verify-full`; `require`, `verify-ca` and `verify-full` are accepted. Prefer `verify-full` with a trusted CA: `require` encrypts but does not always authenticate the server. Percent-encode special characters in credentials. Protect `.env` and the account running this command; environment variables are available to same-user/admin processes. Do not pass credentials in command arguments or commit them. Ambient `PG*` variables are cleared for the child.

A same-date advisory transaction lock serializes cooperating writers; the briefing and all stories are upserted and stale positions deleted in one transaction with `ON_ERROR_STOP`. Identical retries do not update row values/timestamps (identity sequences may advance on conflict). If the client times out or loses confirmation near COMMIT, the outcome is unknown: inspect the edition and safely retry the **same** complete input. A later, different publication for the same date replaces the earlier one, not a merge. Diagnostics are deliberately generic because libpq errors can contain secrets. Exit status 0 means psql confirmed success; 1 means validation, connection, timeout, or transaction failure (outcome may be unknown). Capture and alert on nonzero status when integrating.

## Least-privilege deployment (not applied)

An administrator should create a dedicated login and grant only `USAGE` on schema `tldr`, `SELECT, INSERT, UPDATE` on `tldr.briefings`, and `SELECT, INSERT, UPDATE, DELETE` on `tldr.stories`. Test against a staging database: existing row-level-security policies must allow those operations for the role; the schema as supplied enables RLS and creates no write policies, so grants alone do not bypass it. Have the administrator add role-specific policies only after review, without changing public read access. Whether sequence privileges are needed depends on the actual identity definitions and deployment; verify with the actual role. Do not give the writer ownership, `BYPASSRLS`, superuser, public grants, or broad schema/database privileges. This file does not create the role, policies, or credentials.

Tests use process mocks plus, when PostgreSQL binaries are available, a disposable local trust-auth cluster bound to loopback, with the existing SQL loaded into that throwaway cluster only. The integration test stops and deletes the cluster; it never uses `.env`, Neon or an existing server. Missing binaries/startup errors result in a reported skip, not a successful integration verification.
