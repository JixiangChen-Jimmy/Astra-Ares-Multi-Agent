#!/usr/bin/env python3
"""Create a private, offline-only history audit copy without changing conversations.

SQLite backup captures committed WAL data. Active profiles are not an atomic
cross-database snapshot: use this for compatibility checks, not live migration.
SQLite may maintain source WAL/SHM read bookkeeping even with mode=ro.
Credentials, plugins, hooks and MCP configuration are deliberately excluded.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3


def snapshot(source, destination):
    source, destination = Path(source).resolve(), Path(destination).resolve()
    if destination == source or source in destination.parents:
        raise ValueError("Destination must be outside the source profile")
    if not (source / 'state_5.sqlite').is_file():
        raise ValueError('Indexed state_5.sqlite is required for this audit')
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    manifest = {"source": str(source), "auditOnly": True, "files": {}, "threads": []}
    for name in ("sessions", "archived_sessions"):
        directory = source / name
        if directory.exists():
            if directory.is_symlink() or any(p.is_symlink() for p in directory.rglob('*')):
                raise ValueError('History symlinks require manual inspection before snapshot')
            shutil.copytree(directory, destination / name)
    for src in source.glob("*.sqlite"):
        if src.name.startswith("logs_"):
            continue
        with sqlite3.connect(f"file:{src}?mode=ro", uri=True) as reader:
            with sqlite3.connect(destination / src.name) as writer:
                reader.backup(writer)
                if writer.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise RuntimeError(f"Invalid SQLite backup: {src.name}")
    state = destination / "state_5.sqlite"
    if state.exists():
        with sqlite3.connect(state) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("SELECT id, rollout_path, source, model, history_mode, archived FROM threads").fetchall()
            for row in rows:
                old = Path(row["rollout_path"]).resolve()
                try:
                    relative = old.relative_to(source)
                except ValueError:
                    raise RuntimeError("Profile has rollout references outside its root")
                new = destination / relative
                db.execute("UPDATE threads SET rollout_path=? WHERE id=?", (str(new), row["id"]))
                if "subagent" not in row["source"] and not row["archived"]:
                    manifest["threads"].append({"id": row["id"], "model": row["model"], "historyMode": row["history_mode"], "rollout": str(relative), "exists": new.exists()})
    for path in destination.rglob("*"):
        if path.is_file():
            path.chmod(0o600)
            digest = hashlib.sha256()
            with path.open("rb") as stream:
                for block in iter(lambda: stream.read(4 * 1024 * 1024), b""):
                    digest.update(block)
            manifest["files"][str(path.relative_to(destination))] = digest.hexdigest()
        elif path.is_dir():
            path.chmod(0o700)
    (destination / "audit-snapshot.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({"destination": str(destination), "files": len(manifest["files"]), "primaryThreads": len(manifest["threads"])}))


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("destination")
    args = parser.parse_args()
    snapshot(args.source, args.destination)
