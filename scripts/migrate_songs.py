#!/usr/bin/env python3
"""Merge an explicitly exported song library without replacing other server data."""
import argparse
import json
import os
import sqlite3
import time
from pathlib import Path

FIELDS = ('type', 'title', 'text', 'youtube_url', 'alphabet_key', 'published_at', 'source_url',
          'roman_text', 'raw_text', 'urdu_stanzas_json', 'roman_stanzas_json', 'raw_stanzas_json')


def migrate(db_path: Path, payload: Path):
    os.umask(0o077)
    rows = json.loads(payload.read_text())['items']
    for row in rows:
        if row.get('type') not in {'geet', 'zaboor'} or not row.get('title') or not row.get('text'):
            raise ValueError('Invalid song record')
        for column in FIELDS[-3:]:
            if row.get(column):
                json.loads(row[column])
    db = sqlite3.connect(db_path, timeout=30)
    backup_dir = db_path.parent / 'backups'
    backup_dir.mkdir(exist_ok=True, mode=0o700)
    backup_path = backup_dir / f'before-song-import-{time.time_ns()}.sqlite'
    with sqlite3.connect(backup_path) as backup:
        db.backup(backup)
    inserted = updated = 0
    try:
        with db:
            columns = {row[1] for row in db.execute('PRAGMA table_info(worship_items)')}
            for column in FIELDS:
                if column not in columns:
                    db.execute(f'ALTER TABLE worship_items ADD COLUMN {column} TEXT')
            # Remove only the application's two unchanged demonstration records.
            for kind, title, text in [
                ('zaboor', 'خدا میری پناہ ہے', 'خدا ہماری پناہ اور طاقت ہے۔\nہم تیرے نام کی حمد کرتے ہیں۔'),
                ('geet', 'یسوع ہمارا نجات دہندہ', 'یسوع نام میں آزادی ہے۔\nہم تیری حمد کرتے ہیں۔'),
            ]:
                db.execute("DELETE FROM worship_items WHERE source_url IS NULL AND type=? AND title=? AND text=? AND youtube_url='https://www.youtube.com/watch?v=dQw4w9WgXcQ'", (kind, title, text))
            for row in rows:
                existing = db.execute('SELECT id FROM worship_items WHERE source_url=?', (row.get('source_url'),)).fetchone() if row.get('source_url') else db.execute('SELECT id FROM worship_items WHERE type=? AND title=?', (row['type'], row['title'])).fetchone()
                values = [row.get(column) for column in FIELDS]
                if existing:
                    db.execute(f'UPDATE worship_items SET {", ".join(f"{column}=?" for column in FIELDS)} WHERE id=?', (*values, existing[0]))
                    updated += 1
                else:
                    db.execute(f'INSERT INTO worship_items ({", ".join(FIELDS)}) VALUES ({", ".join("?" for _ in FIELDS)})', values)
                    inserted += 1
        print(f'Imported {inserted}, updated {updated} songs; backup: {backup_path}')
        print('Library counts:', db.execute('SELECT type,COUNT(*) FROM worship_items GROUP BY type').fetchall())
    finally:
        db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', type=Path, required=True)
    parser.add_argument('--songs', type=Path, required=True)
    args = parser.parse_args()
    migrate(args.db, args.songs)
