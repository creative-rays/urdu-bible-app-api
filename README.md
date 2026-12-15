# CYF Urdu Bible API

Project of CYF

API: https://api.cyfpakistan.org/api/health
App: https://bible.cyfpakistan.org

Node 24+ service. `npm ci`, populate server-only `.env` from `.env.example`, and `npm start`.

Required persistent local files in `data/`:

- `bible_189.sqlite`: complete downloaded Urdu Bible, opened read-only.
- `study_texts.sqlite`: WLC Hebrew/Aramaic and SBLGNT Greek source editions, opened read-only.
- `urdu-bible.sqlite`: writable shared commentary, heading, word-study and feedback resources.

These databases and all secrets are deliberately excluded from Git. Back up the SQLite database using SQLite backup, not by copying an active database without its WAL.

`POST /api/commentary` accepts `{bookId,chapter,verse}`. Source headings determine the complete event. `historical_events` reuses its article for all covered verses before generating from Claude. Per-book request queues avoid duplicate generation from concurrent clients in this single-process deployment.

`POST /api/verse-study` accepts the same reference and saves each clicked verse's complete original-language study in `verse_word_studies`. It validates token coverage and preserves the source text. Repeated requests reuse the stored resource.

Web clients always use this API for persisted explanations. Android copies successful responses into its own native SQLite cache for offline use. Claude API credentials never go to clients.

Production runs as a non-root Docker container bound to `127.0.0.1:8790`. Apache handles HTTPS. `compose.yaml` mounts `/srv/cyf-bible/shared/data` and reads `/srv/cyf-bible/shared/server.env`. Updates replace application code without replacing these persistent resources. Run `docker compose up -d --build` after reviewing an update. Only one API container is intended; multiple replicas require a distributed generation lock to preserve the no-duplicate-generation guarantee.
