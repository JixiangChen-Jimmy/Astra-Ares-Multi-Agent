import importlib.util
import json
from pathlib import Path
import sqlite3
import stat
import tempfile
import unittest


spec = importlib.util.spec_from_file_location(
    'provider_migration', Path(__file__).parents[1] / 'scripts/migrate-provider-alias.py'
)
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)

THREAD_ID = '019da4de-d360-7b73-b3ca-db9d95902db2'
SECOND_ID = '019da4f7-fd66-72f1-8631-04577faddccb'


def fixture(root, *, database_provider='OpenAI', header_provider='crs', second_header=False):
    profile = root / 'profile'
    profile.mkdir()
    sessions = profile / 'sessions' / '2026' / '10' / '05'
    sessions.mkdir(parents=True)
    rollout = sessions / ('rollout-2026-10-05T01-17-19-' + THREAD_ID + '.jsonl')
    header = {
        'timestamp': '2026-10-05T01:17:19Z',
        'type': 'session_meta',
        'payload': {'id': THREAD_ID, 'model_provider': header_provider,
                    'base_instructions': 'unchanged "message" text'},
    }
    first = json.dumps(header, separators=(',', ':')).encode() + b'\n'
    tail = b'{"type":"event_msg","payload":{"message":"private \\u2603"}}\n'
    if second_header:
        tail += first
    rollout.write_bytes(first + tail)
    rollout.chmod(0o640)
    with sqlite3.connect(profile / 'state_5.sqlite') as db:
        db.execute('CREATE TABLE threads(id TEXT, rollout_path TEXT, model_provider TEXT, history_mode TEXT)')
        db.execute('INSERT INTO threads VALUES(?,?,?,?)',
                   (THREAD_ID, str(rollout), database_provider, 'legacy'))
    return profile, rollout, first, tail


class ProviderMigration(unittest.TestCase):
    def test_dry_run_and_apply_preserve_all_other_bytes_and_mode(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            profile, rollout, first, tail = fixture(root)
            original = rollout.read_bytes()
            plan = migration.migrate(profile)
            self.assertEqual(plan['results'][0]['action'], 'would_migrate')
            self.assertEqual(rollout.read_bytes(), original)
            backup_dir = root / 'external-backup'
            backup_dir.mkdir()
            result = migration.migrate(profile, apply=True, backup_dir=backup_dir)
            self.assertEqual(result['results'][0]['action'], 'migrated')
            self.assertEqual((backup_dir / (THREAD_ID + '.jsonl')).read_bytes(), original)
            self.assertEqual(rollout.read_bytes(), first.replace(b'"model_provider":"crs"', b'"model_provider":"OpenAI"') + tail)
            self.assertEqual(stat.S_IMODE(rollout.stat().st_mode), 0o640)
            self.assertEqual(migration.migrate(profile)['results'][0]['action'], 'already_openai')
            self.assertEqual(migration.migrate(profile, apply=True, backup_dir=backup_dir)['results'][0]['action'], 'already_openai')

    def test_apply_requires_external_existing_backup_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            profile, rollout, _, _ = fixture(root)
            original = rollout.read_bytes()
            with self.assertRaisesRegex(ValueError, 'requires --backup-dir'):
                migration.migrate(profile, apply=True)
            with self.assertRaisesRegex(ValueError, 'outside the profile'):
                migration.migrate(profile, apply=True, backup_dir=profile / 'sessions')
            self.assertEqual(rollout.read_bytes(), original)

    def test_mismatched_database_provider_is_not_selected(self):
        with tempfile.TemporaryDirectory() as temporary:
            profile, rollout, _, _ = fixture(Path(temporary), database_provider='crs')
            original = rollout.read_bytes()
            self.assertEqual(migration.migrate(profile)['eligibleRows'], 0)
            self.assertEqual(rollout.read_bytes(), original)

    def test_unexpected_or_multiple_header_is_rejected_without_mutation(self):
        for provider, duplicate in [('other', False), ('crs', True)]:
            with self.subTest(provider=provider, duplicate=duplicate):
                with tempfile.TemporaryDirectory() as temporary:
                    profile, rollout, _, _ = fixture(Path(temporary), header_provider=provider,
                                                     second_header=duplicate)
                    original = rollout.read_bytes()
                    with self.assertRaises(ValueError):
                        migration.migrate(profile)
                    self.assertEqual(rollout.read_bytes(), original)

    def test_all_rows_are_validated_before_the_first_replacement(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            profile, rollout, _, _ = fixture(root)
            original = rollout.read_bytes()
            invalid = rollout.with_name('rollout-2026-10-05T01-18-19-' + SECOND_ID + '.jsonl')
            invalid.write_text(json.dumps({'type': 'session_meta', 'payload': {
                'id': SECOND_ID, 'model_provider': 'unexpected'}}) + '\n')
            with sqlite3.connect(profile / 'state_5.sqlite') as db:
                db.execute('INSERT INTO threads VALUES(?,?,?,?)',
                           (SECOND_ID, str(invalid), 'OpenAI', 'legacy'))
            backups = root / 'backups'
            backups.mkdir()
            with self.assertRaisesRegex(ValueError, 'Unexpected legacy rollout provider'):
                migration.migrate(profile, apply=True, backup_dir=backups)
            self.assertEqual(rollout.read_bytes(), original)
            self.assertEqual(list(backups.iterdir()), [])

    def test_path_escape_and_symlink_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            profile, rollout, _, _ = fixture(root)
            with sqlite3.connect(profile / 'state_5.sqlite') as db:
                db.execute('UPDATE threads SET rollout_path=?',
                           (str(root / ('outside-' + THREAD_ID + '.jsonl')),))
            with self.assertRaises(ValueError):
                migration.migrate(profile)
            with sqlite3.connect(profile / 'state_5.sqlite') as db:
                db.execute('UPDATE threads SET rollout_path=?', (str(rollout),))
            alias = rollout.with_name('alias-' + THREAD_ID + '.jsonl')
            alias.symlink_to(rollout)
            with sqlite3.connect(profile / 'state_5.sqlite') as db:
                db.execute('UPDATE threads SET rollout_path=?', (str(alias),))
            with self.assertRaisesRegex(ValueError, 'symlink'):
                migration.migrate(profile)


if __name__ == '__main__':
    unittest.main()
