#!/usr/bin/env python3
"""Reconcile legacy rollout provider headers with an already-migrated state DB.

Dry-run by default. Apply requires an external backup directory and a quiescent
profile: no Codex process may write the selected rollouts during replacement.
Only session_meta.payload.model_provider changes from crs to OpenAI.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import tempfile


PROVIDER_TOKEN = re.compile(rb'("model_provider"\s*:\s*")crs(")')
THREAD_ID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON key in rollout header')
        result[key] = value
    return result


def decode_header(line, thread_id):
    if not line.endswith(b'\n'):
        raise ValueError('Rollout header must end with a newline')
    try:
        header = json.loads(line, object_pairs_hook=unique_object)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError('Invalid rollout header JSON') from error
    if not isinstance(header, dict) or header.get('type') != 'session_meta':
        raise ValueError('Expected one session_meta header on the first line')
    payload = header.get('payload')
    if not isinstance(payload, dict) or payload.get('id') != thread_id:
        raise ValueError('Rollout header ID does not match indexed thread')
    provider = payload.get('model_provider')
    if provider not in ('crs', 'OpenAI'):
        raise ValueError('Unexpected legacy rollout provider')
    return header, provider


def checked_path(profile, thread_id, rollout_path):
    if not THREAD_ID.fullmatch(thread_id):
        raise ValueError('Invalid indexed thread ID')
    path = Path(rollout_path)
    if not path.is_absolute() or not path.name.endswith('-' + thread_id + '.jsonl'):
        raise ValueError('Rollout filename does not end with the indexed thread ID')
    try:
        relative = path.relative_to(profile)
    except ValueError as error:
        raise ValueError('Indexed rollout escapes the profile') from error
    if not relative.parts or relative.parts[0] != 'sessions' or '..' in relative.parts:
        raise ValueError('Expected rollout under the profile sessions directory')
    current = profile
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise ValueError('Rollout path contains a symlink')
    if not path.is_file() or path.resolve() != path:
        raise ValueError('Indexed rollout is missing or resolves outside the profile')
    return path


def inspect_rollout(path, thread_id):
    digest = hashlib.sha256()
    count = 0
    with path.open('rb') as stream:
        first = stream.readline()
        header, provider = decode_header(first, thread_id)
        digest.update(first)
        count += len(first)
        for line in stream:
            digest.update(line)
            count += len(line)
            try:
                record = json.loads(line)
            except (UnicodeDecodeError, json.JSONDecodeError) as error:
                raise ValueError('Invalid rollout JSONL record') from error
            if isinstance(record, dict) and record.get('type') == 'session_meta':
                raise ValueError('Multiple session_meta records in one rollout')
    if provider == 'crs':
        matches = list(PROVIDER_TOKEN.finditer(first))
        if len(matches) != 1:
            raise ValueError('Expected exactly one literal provider token in header')
        updated = first[:matches[0].start()] + matches[0].group(1) + b'OpenAI' + matches[0].group(2) + first[matches[0].end():]
        changed, new_provider = decode_header(updated, thread_id)
        if new_provider != 'OpenAI' or changed != {**header, 'payload': {**header['payload'], 'model_provider': 'OpenAI'}}:
            raise ValueError('Provider token replacement altered other header fields')
    return {'path': path, 'threadId': thread_id, 'provider': provider,
            'sha256': digest.hexdigest(), 'bytes': count}


def fsync_directory(path):
    descriptor = os.open(str(path), os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def apply_one(item, backup_dir):
    source = item['path']
    backup = backup_dir / (item['threadId'] + '.jsonl')
    if backup.exists() or backup.is_symlink():
        raise ValueError('Backup already exists for indexed thread')
    original_stat = source.stat()
    mode = stat.S_IMODE(original_stat.st_mode)
    with source.open('rb') as reader, backup.open('xb') as writer:
        os.chmod(backup, mode)
        shutil.copyfileobj(reader, writer)
        writer.flush()
        os.fsync(writer.fileno())
    fsync_directory(backup_dir)
    if inspect_rollout(backup, item['threadId'])['sha256'] != item['sha256']:
        raise ValueError('Backup does not match planned rollout')
    descriptor, temporary_name = tempfile.mkstemp(prefix='.provider-alias-', dir=str(source.parent))
    temporary = Path(temporary_name)
    try:
        with os.fdopen(descriptor, 'wb') as writer, backup.open('rb') as reader:
            first = reader.readline()
            match = PROVIDER_TOKEN.search(first)
            writer.write(first[:match.start()] + match.group(1) + b'OpenAI' + match.group(2) + first[match.end():])
            shutil.copyfileobj(reader, writer)
            writer.flush()
            os.fchmod(writer.fileno(), mode)
            os.fsync(writer.fileno())
        current = source.stat()
        if (current.st_ino, current.st_size, current.st_mtime_ns) != (original_stat.st_ino, original_stat.st_size, original_stat.st_mtime_ns):
            raise ValueError('Rollout changed during migration; backup retained')
        os.replace(str(temporary), str(source))
        fsync_directory(source.parent)
    finally:
        if temporary.exists():
            temporary.unlink()
    return backup


def migrate(profile, *, apply=False, backup_dir=None):
    supplied_profile = Path(profile)
    if supplied_profile.is_symlink():
        raise ValueError('Profile cannot be a symlink')
    profile = supplied_profile.resolve()
    if not profile.is_dir() or (profile / 'state_5.sqlite').is_symlink():
        raise ValueError('Expected a real profile with state_5.sqlite')
    state = profile / 'state_5.sqlite'
    if not state.is_file():
        raise ValueError('Expected state_5.sqlite')
    if apply:
        if backup_dir is None:
            raise ValueError('--apply requires --backup-dir')
        supplied_backup = Path(backup_dir)
        if supplied_backup.is_symlink():
            raise ValueError('Backup directory cannot be a symlink')
        backup_dir = supplied_backup.resolve()
        if not backup_dir.is_dir() or backup_dir == profile or profile in backup_dir.parents or backup_dir in profile.parents:
            raise ValueError('Backup directory must exist outside the profile')
    elif backup_dir is not None:
        raise ValueError('--backup-dir is only used with --apply')

    uri = 'file:{}?mode=ro'.format(state.as_posix())
    with sqlite3.connect(uri, uri=True) as db:
        rows = db.execute(
            "SELECT id, rollout_path FROM threads WHERE model_provider='OpenAI' AND history_mode='legacy' ORDER BY id"
        ).fetchall()
    inspected = []
    for thread_id, rollout_path in rows:
        path = checked_path(profile, thread_id, rollout_path)
        item = inspect_rollout(path, thread_id)
        inspected.append(item)
    if apply:
        for item in inspected:
            if item['provider'] == 'crs':
                backup = backup_dir / (item['threadId'] + '.jsonl')
                if backup.exists() or backup.is_symlink():
                    raise ValueError('Backup already exists for indexed thread')
    results = []
    for item in inspected:
        result = {key: item[key] for key in ('threadId', 'provider', 'sha256', 'bytes')}
        result['action'] = 'already_openai' if item['provider'] == 'OpenAI' else 'would_migrate'
        if apply and item['provider'] == 'crs':
            apply_one(item, backup_dir)
            result['action'] = 'migrated'
        results.append(result)
    return {'profile': str(profile), 'mode': 'apply' if apply else 'dry_run',
            'eligibleRows': len(rows), 'results': results}


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('profile', help='Codex profile directory; dry-run by default')
    parser.add_argument('--apply', action='store_true', help='Rewrite checked legacy headers')
    parser.add_argument('--backup-dir', help='Existing external directory for original rollouts')
    arguments = parser.parse_args()
    try:
        print(json.dumps(migrate(arguments.profile, apply=arguments.apply,
                                 backup_dir=arguments.backup_dir), indent=2))
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, 'Provider alias migration refused: {}\n'.format(error))
