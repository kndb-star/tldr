"""Publish structured TLDR JSON to the existing Postgres schema.

See docs/writer.md for the input contract, privileges, and operational guidance.
"""
import argparse
import base64
import json
import os
import re
import subprocess
import sys
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urlsplit, parse_qsl, unquote

ROOT = Path(__file__).resolve().parent


def _object(value, allowed, context):
    if not isinstance(value, dict) or set(value) - set(allowed):
        raise ValueError(f"{context} must be an object with only supported fields")
    return value


def _text(value, context, optional=False):
    if optional and value is None:
        return None
    if not isinstance(value, str) or not value.strip() or "\x00" in value:
        raise ValueError(f"{context} must be nonempty text without NUL")
    return value


def _url(value, context):
    value = _text(value, context)
    if value != value.strip() or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in value) or "\\" in value:
        raise ValueError(f"{context} must be an absolute HTTPS URL")
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        raise ValueError(f"{context} must be an absolute HTTPS URL") from None
    if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None or parsed.password is not None or port == 0:
        raise ValueError(f"{context} must be an absolute HTTPS URL without credentials")
    return value


def validate(data):
    _object(data, ("edition_date", "title", "coverage_note", "source_run_at", "stories"), "briefing")
    day = data.get("edition_date")
    try:
        if not isinstance(day, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", day):
            raise ValueError
        date.fromisoformat(day)
    except ValueError:
        raise ValueError("edition_date must be a valid YYYY-MM-DD date") from None
    run_at = data.get("source_run_at")
    if run_at is not None:
        try:
            if not isinstance(run_at, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})", run_at):
                raise ValueError
            if datetime.fromisoformat(run_at.replace("Z", "+00:00")).utcoffset() is None:
                raise ValueError
        except ValueError:
            raise ValueError("source_run_at must be an ISO 8601 timestamp with timezone") from None
    stories = data.get("stories")
    if not isinstance(stories, list) or not stories:
        raise ValueError("stories must be a nonempty array")
    result = {"edition_date": day, "title": _text(data.get("title"), "title"),
              "coverage_note": _text(data.get("coverage_note"), "coverage_note", True),
              "source_run_at": run_at, "stories": []}
    for i, story in enumerate(stories, 1):
        context = f"story {i}"
        _object(story, ("headline", "summary", "source_links", "action_note", "image_url", "image_alt"), context)
        links = story.get("source_links")
        if not isinstance(links, list) or not links:
            raise ValueError(f"{context} requires at least one source")
        checked_links = []
        for link in links:
            _object(link, ("label", "url"), f"{context} source")
            checked_links.append({"label": _text(link.get("label"), f"{context} source label"),
                                  "url": _url(link.get("url"), f"{context} source URL")})
        image_url = story.get("image_url")
        image_alt = story.get("image_alt")
        if (image_url is None) != (image_alt is None):
            raise ValueError(f"{context} image_url and image_alt must be supplied together")
        result["stories"].append({"display_order": i,
            "headline": _text(story.get("headline"), f"{context} headline"),
            "summary": _text(story.get("summary"), f"{context} summary"),
            "source_links": checked_links,
            "action_note": _text(story.get("action_note"), f"{context} action_note", True),
            "image_url": _url(image_url, f"{context} image URL") if image_url is not None else None,
            "image_alt": _text(image_alt, f"{context} image alt") if image_alt is not None else None})
    return result


def sql_for(data):
    # Data travels as base64-encoded UTF-8 JSON, never as executable SQL/psql syntax.
    encoded = base64.b64encode(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).decode("ascii")
    return f"""\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_encoding TO 'UTF8';
SELECT pg_advisory_xact_lock(hashtextextended('tldr-briefing:' || (convert_from(decode('{encoded}', 'base64'), 'UTF8')::jsonb->>'edition_date'), 0));
WITH payload AS (SELECT convert_from(decode('{encoded}', 'base64'), 'UTF8')::jsonb AS d)
INSERT INTO tldr.briefings (edition_date, title, coverage_note, source_run_at)
SELECT (d->>'edition_date')::date, d->>'title', d->>'coverage_note', (d->>'source_run_at')::timestamptz FROM payload
ON CONFLICT (edition_date) DO UPDATE SET title = EXCLUDED.title, coverage_note = EXCLUDED.coverage_note,
source_run_at = EXCLUDED.source_run_at, updated_at = now()
WHERE (tldr.briefings.title, tldr.briefings.coverage_note, tldr.briefings.source_run_at)
IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.coverage_note, EXCLUDED.source_run_at);
WITH payload AS (SELECT convert_from(decode('{encoded}', 'base64'), 'UTF8')::jsonb AS d)
INSERT INTO tldr.stories (briefing_id, display_order, headline, summary, source_links, action_note, image_url, image_alt)
SELECT b.id, (s->>'display_order')::integer, s->>'headline', s->>'summary', s->'source_links', s->>'action_note', s->>'image_url', s->>'image_alt'
FROM payload p JOIN tldr.briefings b ON b.edition_date = (p.d->>'edition_date')::date
CROSS JOIN LATERAL jsonb_array_elements(p.d->'stories') AS s
ON CONFLICT (briefing_id, display_order) DO UPDATE SET headline = EXCLUDED.headline, summary = EXCLUDED.summary,
source_links = EXCLUDED.source_links, action_note = EXCLUDED.action_note, image_url = EXCLUDED.image_url, image_alt = EXCLUDED.image_alt
WHERE (tldr.stories.headline, tldr.stories.summary, tldr.stories.source_links, tldr.stories.action_note, tldr.stories.image_url, tldr.stories.image_alt)
IS DISTINCT FROM (EXCLUDED.headline, EXCLUDED.summary, EXCLUDED.source_links, EXCLUDED.action_note, EXCLUDED.image_url, EXCLUDED.image_alt);
WITH payload AS (SELECT convert_from(decode('{encoded}', 'base64'), 'UTF8')::jsonb AS d)
DELETE FROM tldr.stories s USING tldr.briefings b, payload p
WHERE s.briefing_id = b.id AND b.edition_date = (p.d->>'edition_date')::date
AND s.display_order > jsonb_array_length(p.d->'stories');
COMMIT;
"""


def read_url(env_path):
    # An explicit environment variable wins. .env supports KEY=value and optional matching quotes.
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    try:
        lines = env_path.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        raise ValueError("DATABASE_URL is not set and the environment file cannot be read") from None
    values = []
    for line in lines:
        match = re.match(r"^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*?)\s*$", line)
        if match:
            value = match.group(1)
            if len(value) >= 2 and value[0] in "\"'" and value[-1] == value[0]:
                value = value[1:-1]
            values.append(value)
    if len(values) != 1 or not values[0]:
        raise ValueError("environment file must contain exactly one nonempty DATABASE_URL")
    return values[0]


def publish(data, database_url, psql="psql", runner=subprocess.run, *, _allow_insecure_local=False):
    # Split the URI into libpq environment variables: psql does not expand a URI
    # placed in PGDATABASE. Credentials must never appear on the command line.
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("PG")}
    try:
        uri = urlsplit(database_url)
        if uri.scheme not in ("postgres", "postgresql") or not uri.hostname or not uri.path.startswith("/") or not uri.path[1:] or uri.fragment or "," in uri.netloc:
            raise ValueError
        pairs = parse_qsl(uri.query, keep_blank_values=True, strict_parsing=True)
        params = dict(pairs)
        allowed = {"sslmode": "PGSSLMODE", "channel_binding": "PGCHANNELBINDING", "sslrootcert": "PGSSLROOTCERT"}
        if len(pairs) != len(params) or set(params) - set(allowed):
            raise ValueError
        mode = params.get("sslmode", "verify-full")
        if mode not in ("require", "verify-ca", "verify-full") and not (_allow_insecure_local and uri.hostname in ("127.0.0.1", "::1") and mode == "disable"):
            raise ValueError
        params["sslmode"] = mode
        if "channel_binding" in params and params["channel_binding"] not in ("disable", "prefer", "require"):
            raise ValueError
        if "sslrootcert" in params and not params["sslrootcert"]:
            raise ValueError
        dbname = unquote(uri.path[1:])
        if not re.fullmatch(r"[A-Za-z0-9_.-]{1,63}", dbname):
            raise ValueError
        env.update({"PGHOST": uri.hostname, "PGDATABASE": dbname})
        if uri.port is not None: env["PGPORT"] = str(uri.port)
        if uri.username is not None: env["PGUSER"] = unquote(uri.username)
        if uri.password is not None: env["PGPASSWORD"] = unquote(uri.password)
        for key, value in params.items(): env[allowed[key]] = value
    except (ValueError, UnicodeError):
        raise ValueError("DATABASE_URL must be a single-host PostgreSQL URI with supported options") from None
    env["PGCONNECT_TIMEOUT"] = "10"
    env["PGCLIENTENCODING"] = "UTF8"
    env["PGAPPNAME"] = "tldr-writer"
    dbname = env["PGDATABASE"].replace("\\", "\\\\").replace("'", "\\'")
    try:
        result = runner([psql, "-X", "-q", "-w", "--dbname", f"dbname='{dbname}'", "-v", "ON_ERROR_STOP=1"],
                        input=sql_for(data).encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                        env=env, timeout=60, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError("psql could not start or timed out; publication outcome may be unknown") from None
    if result.returncode:
        # Do not expose psql diagnostics: connection errors can contain secrets.
        raise RuntimeError("psql failed; transaction was not confirmed (retry the same input)")


def reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("JSON contains duplicate object keys")
        result[key] = value
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="UTF-8 structured JSON briefing")
    parser.add_argument("--env-file", type=Path, default=ROOT / ".env", help="DATABASE_URL file (default: project .env)")
    parser.add_argument("--psql", default="psql", help="psql executable or full path")
    parser.add_argument("--check", action="store_true", help="validate input only; do not connect")
    args = parser.parse_args(argv)
    try:
        data = validate(json.loads(args.input.read_text(encoding="utf-8-sig"), object_pairs_hook=reject_duplicate_keys))
        if args.check:
            print("Briefing is valid; no database connection made.")
            return 0
        url = read_url(args.env_file)
        if not (url.startswith("postgresql://") or url.startswith("postgres://")):
            raise ValueError("DATABASE_URL must be a PostgreSQL URI")
        publish(data, url, args.psql)
    except (OSError, UnicodeError, ValueError, RuntimeError) as exc:
        # Input/file/connection exceptions are intentionally not interpolated: they may contain secrets.
        message = str(exc) if isinstance(exc, (ValueError, RuntimeError)) and not isinstance(exc, json.JSONDecodeError) else "could not read or parse input"
        print(f"Publication failed: {message}", file=sys.stderr)
        return 1
    print(f"Published briefing {data['edition_date']} ({len(data['stories'])} stories).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
