import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import writer


SCRATCH = os.environ.get("HERMES_SCRATCH")
if os.name == "nt" and (Path.home() / "AppData/Local/hermes/cache/scratch").is_dir():
    SCRATCH = str(Path.home() / "AppData/Local/hermes/cache/scratch")

DATA = {"edition_date": "2026-12-30", "title": "Tech TL;DR", "coverage_note": "Uncertain timing",
        "source_run_at": "2026-12-30T12:02:13+05:30",
        "stories": [{"headline": "News", "summary": "Summary", "source_links": [{"label": "Source", "url": "https://example.com/news"}]}]}


class FakeDatabase:
    """Mock psql's transaction lifecycle; committed state is isolated on failure."""
    def __init__(self):
        self.committed = {}
        self.fail = False

    def run(self, args, **kwargs):
        import base64
        import re
        sql = kwargs['input'].decode('utf-8')
        assert sql.index('BEGIN;') < sql.index('INSERT INTO tldr.briefings')
        assert sql.index('INSERT INTO tldr.stories') < sql.index('DELETE FROM tldr.stories') < sql.index('COMMIT;')
        encoded = re.search(r"decode\('([A-Za-z0-9+/=]+)', 'base64'\)", sql).group(1)
        data = json.loads(base64.b64decode(encoded))
        working = copy.deepcopy(self.committed)
        working[data['edition_date']] = data
        if self.fail:
            return subprocess.CompletedProcess(args, 3, b'', b'injected failure')
        self.committed = working
        return subprocess.CompletedProcess(args, 0, b'', b'')


class WriterTests(unittest.TestCase):
    def test_valid_minimal_briefing(self):
        self.assertEqual(writer.validate(DATA)["stories"][0]["display_order"], 1)

    def test_validation_rejects_unsafe_or_missing_sources_and_images(self):
        for link in ["http://example.com", "https://evil.test@site.test", "https://example.com/\nhi", "javascript:alert(1)", "https://[broken"]:
            data = copy.deepcopy(DATA)
            data["stories"][0]["source_links"][0]["url"] = link
            with self.subTest(link=link), self.assertRaises(ValueError): writer.validate(data)
        for field, value in [("source_links", []), ("image_url", "https://example.com/image.png"), ("image_alt", "alt"), ("image_url", "data:image/png,hi")]:
            data = copy.deepcopy(DATA)
            data["stories"][0][field] = value
            with self.subTest(field=field, value=value), self.assertRaises(ValueError): writer.validate(data)

    def test_rejects_invalid_dates_unknown_fields_and_naive_timestamps(self):
        for field, value in [("edition_date", "2026-02-30"), ("source_run_at", "2026-12-30T12:00:00"), ("other", "value")]:
            data = copy.deepcopy(DATA); data[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError): writer.validate(data)

    def test_idempotent_and_rollback_with_transaction_mock(self):
        db = FakeDatabase()
        data = writer.validate(DATA)
        writer.publish(data, "postgresql://mock/db", runner=db.run)
        first = copy.deepcopy(db.committed)
        writer.publish(data, "postgresql://mock/db", runner=db.run)
        self.assertEqual(first, db.committed)
        changed = copy.deepcopy(DATA)
        changed["title"] = "Changed"
        changed["stories"].append(copy.deepcopy(changed["stories"][0]))
        db.fail = True
        with self.assertRaises(RuntimeError): writer.publish(writer.validate(changed), "postgresql://mock/db", runner=db.run)
        self.assertEqual(first, db.committed)

    def test_cli_check_does_not_read_environment_or_connect(self):
        with tempfile.TemporaryDirectory(dir=SCRATCH) as tmp:
            path = Path(tmp) / "briefing.json"
            path.write_text(json.dumps(DATA), encoding="utf-8")
            with mock.patch.object(writer, "read_url", side_effect=AssertionError("connected")):
                self.assertEqual(writer.main([str(path), "--check"]), 0)

    def test_duplicate_json_keys_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            json.loads('{"title":"first","title":"second"}', object_pairs_hook=writer.reject_duplicate_keys)

    def test_environment_file_and_percent_encoded_credentials(self):
        with tempfile.TemporaryDirectory(dir=SCRATCH) as tmp:
            envfile = Path(tmp) / "local.env"
            envfile.write_text("DATABASE_URL='postgresql://user:p%40ss@host/db?sslmode=require'\n", encoding="utf-8")
            with mock.patch.dict(os.environ, {}, clear=True):
                url = writer.read_url(envfile)
            def runner(args, **kwargs):
                self.assertEqual(kwargs['env']['PGPASSWORD'], 'p@ss')
                self.assertEqual(kwargs['env']['PGSSLMODE'], 'require')
                return subprocess.CompletedProcess(args, 0, b'', b'')
            writer.publish(writer.validate(DATA), url, runner=runner)

    def test_untrusted_connection_options_are_rejected(self):
        for url in ("postgresql://host/db?sslmode=disable", "postgresql://host/db?sslmode=prefer", "postgresql://host/db?sslmode=require&sslmode=disable", "postgresql://host/db?service=evil"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                writer.publish(writer.validate(DATA), url, runner=mock.Mock())

    def test_psql_honors_database_uri_over_ambient_pg_service(self):
        env = {"PGSERVICE": "untrusted", "PGOPTIONS": "-c statement_timeout=1"}
        def runner(args, **kwargs):
            self.assertNotIn("PGSERVICE", kwargs["env"])
            self.assertNotIn("PGOPTIONS", kwargs["env"])
            return subprocess.CompletedProcess(args, 0, b"", b"")
        with mock.patch.dict(os.environ, env):
            writer.publish(writer.validate(DATA), "postgresql://host/db", runner=runner)

    def test_psql_receives_secret_only_in_environment_and_hides_diagnostics(self):
        secret = "postgresql://user:s3cret@host/db"
        def runner(args, **kwargs):
            self.assertNotIn(secret, repr(args))
            self.assertEqual(kwargs["env"]["PGPASSWORD"], "s3cret")
            self.assertNotIn(secret.encode(), kwargs["input"])
            return subprocess.CompletedProcess(args, 1, b"", secret.encode())
        with self.assertRaisesRegex(RuntimeError, "not confirmed") as exc:
            writer.publish(writer.validate(DATA), secret, runner=runner)
        self.assertNotIn(secret, str(exc.exception))


if __name__ == "__main__": unittest.main()
