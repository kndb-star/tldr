# Agent Guide — TL;DR

Static daily tech briefing deployed to GitHub Pages. No database, API, backend, build dependencies, tests, or docs beyond this file.

## Layout

- `web/index.html`, `web/styles.css`, `web/app.js` — frontend
- `web/data/index.json` — archive index, newest first
- `web/data/YYYY-MM-DD.json` — one daily edition
- `build.cjs` — copies `web/` (including `web/data/` and root `CNAME`) into `dist/`
- `.github/workflows/deploy-pages.yml` — builds and deploys `dist/` on push to `main`

## Publishing a daily briefing

1. Write `web/data/YYYY-MM-DD.json` (one file per day, year-first date).
2. Add/replace that edition at the top of `web/data/index.json`.
3. Commit and push to `main`. The GitHub Actions workflow redeploys automatically. Never commit secrets.

`edition_date` is the unique key: rerunning the same date overwrites that day's file and replaces its index entry.

### Day file

```json
{
  "edition_date": "2026-12-31",
  "title": "Tech TL;DR, Thursday 31 December",
  "coverage_note": "Optional context for the edition.",
  "source_run_at": "2026-12-31T01:30:00Z",
  "stories": [
    {
      "display_order": 1,
      "headline": "Story headline",
      "summary": "Two or three sentence gist.",
      "source_links": [{ "label": "Outlet name", "url": "https://example.com/story" }],
      "action_note": "Optional take-note text.",
      "image_url": null,
      "image_alt": null
    }
  ]
}
```

Required: `edition_date`, `title`, `stories` (nonempty), and per story `display_order`, `headline`, `summary`, `source_links` (nonempty array of `{label, url}`). Optional fields may be `null` or omitted. No database ids or bookkeeping timestamps. `source_run_at` must be ISO 8601 with timezone. URLs must be absolute `https://` without credentials. If an image is used, provide both `image_url` and `image_alt`. Stories are rendered in ascending `display_order`.

### Index file

```json
{
  "editions": [
    {
      "edition_date": "2026-12-31",
      "title": "Tech TL;DR, Thursday 31 December",
      "headlines": ["Story headline", "Second headline"]
    }
  ]
}
```

Keep editions sorted newest first and unique by `edition_date`.

## Local preview

```powershell
node build.cjs
python -m http.server 8765 --bind 127.0.0.1 --directory dist
```

Open `http://127.0.0.1:8765/`. The frontend validates JSON strictly; malformed files show an error state. Empty `editions` shows the empty state.

## Constraints

- Keep the existing UI design unless asked: centered single-column content, theme toggle top right, no sidebar, Today's Briefing left, sticky Archives top right.
- No API URLs, repository secrets, database, extra dependencies, or build tooling needed.
- Avoid adding extra files or bloat to the repo.
