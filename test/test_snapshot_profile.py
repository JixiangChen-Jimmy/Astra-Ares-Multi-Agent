import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('snapshot', Path(__file__).parents[1] / 'scripts/snapshot-profile.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SnapshotSafety(unittest.TestCase):
    def test_committed_wal_and_source_paths_are_preserved(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / 'source'
            source.mkdir()
            (source / 'sessions').mkdir()
            rollout = source / 'sessions/history.jsonl'
            rollout.write_text('{}\n')
            with sqlite3.connect(source / 'state_5.sqlite') as db:
                db.execute('PRAGMA journal_mode=WAL')
                db.execute('CREATE TABLE threads(id,rollout_path,source,model,history_mode,archived)')
                db.execute('INSERT INTO threads VALUES(?,?,?,?,?,?)', ('test', str(rollout), 'cli', 'Astra-Jev', 'paginated', 0))
                db.commit()
                module.snapshot(source, root / 'audit')
                self.assertEqual(db.execute('SELECT rollout_path FROM threads').fetchone()[0], str(rollout))
            with sqlite3.connect(root / 'audit/state_5.sqlite') as db:
                self.assertEqual(db.execute('SELECT rollout_path FROM threads').fetchone()[0], str(root / 'audit/sessions/history.jsonl'))
            manifest = json.loads((root / 'audit/audit-snapshot.json').read_text())
            self.assertEqual(len(manifest['threads']), 1)
            self.assertEqual(rollout.read_text(), '{}\n')

    def test_escaping_rollout_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / 'source'
            source.mkdir()
            with sqlite3.connect(source / 'state_5.sqlite') as db:
                db.execute('CREATE TABLE threads(id,rollout_path,source,model,history_mode,archived)')
                db.execute('INSERT INTO threads VALUES(?,?,?,?,?,?)', ('test', str(source / 'sessions/../../outside.jsonl'), 'cli', 'Astra-Jev', 'legacy', 0))
            with self.assertRaises(RuntimeError):
                module.snapshot(source, root / 'audit')
            self.assertFalse((root / 'audit/audit-snapshot.json').exists())

    def test_missing_state_and_nested_destination_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary)
            with self.assertRaises(ValueError):
                module.snapshot(source, source / 'nested')
            with self.assertRaises(ValueError):
                module.snapshot(source, source.parent / (source.name + '-absent'))


if __name__ == '__main__':
    unittest.main()
