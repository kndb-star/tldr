"""Optional real SQL integration against a disposable local PostgreSQL cluster.

No Neon credentials or existing server are used. Requires initdb, pg_ctl, psql.
"""
import copy
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import unittest

import writer
from writer_test import DATA


BINARIES = [shutil.which(name) for name in ("initdb", "pg_ctl", "psql")]


@unittest.skipUnless(all(BINARIES), "local PostgreSQL binaries not available")
class LocalPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        scratch = os.environ.get("HERMES_SCRATCH") or os.environ.get("TMPDIR")
        if os.name == "nt" and (Path.home() / "AppData/Local/hermes/cache/scratch").is_dir():
            scratch = str(Path.home() / "AppData/Local/hermes/cache/scratch")
        if scratch and not Path(scratch).is_dir():
            scratch = None
        cls.tmp = tempfile.TemporaryDirectory(prefix="tldr-writer-", dir=scratch)
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.dir = Path(cls.tmp.name)
        cls.cluster = cls.dir / "data"
        cls.log = cls.dir / "postgres.log"
        cls.env = {key: value for key, value in os.environ.items() if not key.upper().startswith("PG")}
        try:
            subprocess.run([BINARIES[0], "-D", str(cls.cluster), "-U", "tldr_test", "-A", "trust", "--encoding=UTF8", "--no-locale"], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=cls.env)
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0)); cls.port = sock.getsockname()[1]
            subprocess.run([BINARIES[1], "-D", str(cls.cluster), "-l", str(cls.log), "-o", f'-h 127.0.0.1 -p {cls.port}', "-w", "start"], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=cls.env, timeout=30)
        except (OSError, subprocess.SubprocessError) as exc:
            if cls.cluster.exists():
                subprocess.run([BINARIES[1], "-D", str(cls.cluster), "-m", "immediate", "-w", "stop"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=cls.env, timeout=30)
            raise unittest.SkipTest(f"could not start disposable local Postgres: {type(exc).__name__}") from None
        cls.addClassCleanup(cls.stop)
        cls.url = f"postgresql://tldr_test@127.0.0.1:{cls.port}/postgres?sslmode=disable"
        schema = (writer.ROOT / "database" / "schema_and_initial_briefing.sql").read_text(encoding="utf-8")
        cls.psql(schema)

    @classmethod
    def stop(cls):
        subprocess.run([BINARIES[1], "-D", str(cls.cluster), "-m", "immediate", "-w", "stop"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=cls.env, timeout=30)

    @classmethod
    def psql(cls, sql):
        env = dict(cls.env, PGHOST='127.0.0.1', PGPORT=str(cls.port), PGUSER='tldr_test', PGDATABASE='postgres', PGSSLMODE='disable', PGCLIENTENCODING="UTF8")
        result = subprocess.run([BINARIES[2], "-X", "-q", "-t", "-A", "-w", "--dbname", "", "-v", "ON_ERROR_STOP=1"], input=sql.encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        if result.returncode:
            raise AssertionError(result.stderr.decode(errors="replace"))
        return result.stdout.decode().strip()

    def test_real_idempotency_stale_removal_and_transaction_rollback(self):
        data = copy.deepcopy(DATA)
        data['edition_date'] = '2026-12-31'
        data['title'] = "Title ' \\set x bad"
        data['stories'].append(copy.deepcopy(data['stories'][0]))
        data = writer.validate(data)
        writer.publish(data, self.url, BINARIES[2], _allow_insecure_local=True)
        first = self.psql("SELECT row_to_json(b)::text FROM tldr.briefings b WHERE edition_date='2026-12-31'; SELECT json_agg(s ORDER BY display_order)::text FROM tldr.stories s JOIN tldr.briefings b ON b.id=s.briefing_id WHERE b.edition_date='2026-12-31';")
        writer.publish(data, self.url, BINARIES[2], _allow_insecure_local=True)
        self.assertEqual(first, self.psql("SELECT row_to_json(b)::text FROM tldr.briefings b WHERE edition_date='2026-12-31'; SELECT json_agg(s ORDER BY display_order)::text FROM tldr.stories s JOIN tldr.briefings b ON b.id=s.briefing_id WHERE b.edition_date='2026-12-31';"))
        changed = copy.deepcopy(data)
        changed['title'] = 'Should rollback'
        changed['stories'][1]['headline'] = None
        with self.assertRaises(RuntimeError): writer.publish(changed, self.url, BINARIES[2], _allow_insecure_local=True)
        self.assertEqual(first, self.psql("SELECT row_to_json(b)::text FROM tldr.briefings b WHERE edition_date='2026-12-31'; SELECT json_agg(s ORDER BY display_order)::text FROM tldr.stories s JOIN tldr.briefings b ON b.id=s.briefing_id WHERE b.edition_date='2026-12-31';"))
        data['stories'].pop()
        writer.publish(data, self.url, BINARIES[2], _allow_insecure_local=True)
        self.assertEqual('1', self.psql("SELECT count(*) FROM tldr.stories s JOIN tldr.briefings b ON b.id=s.briefing_id WHERE b.edition_date='2026-12-31';"))
        self.assertEqual('3', self.psql("SELECT count(*) FROM tldr.stories s JOIN tldr.briefings b ON b.id=s.briefing_id WHERE b.edition_date='2026-12-30';"))
