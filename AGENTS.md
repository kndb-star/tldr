# Agent Guide — TL;DR

Static daily briefings for multiple sections (currently Tech and Gaming) deployed to GitHub Pages. No database, API, backend, build dependencies, tests, or docs beyond this file.

## Layout

- `web/index.html`, `web/styles.css`, `web/app.js` — frontend; section tabs are rendered from `sections.json`
- `web/data/sections.json` — ordered list of sections shown as tabs
- `web/data/interests.json` — editorial interest lists for each section; consult these when researching briefings (the website and scheduler do not read them automatically)
- `web/data/<section>/index.json` — archive index for that section, newest first
- `web/data/<section>/YYYY-MM-DD.json` — one daily edition
- `build.cjs` — copies `web/` (including `web/data/` and root `CNAME`) into `dist/`
- `.github/workflows/deploy-pages.yml` — builds and deploys `dist/` on push to `main`

Current sections: `tech` and `gaming`. Gaming updates (Dota 2, CS2, Clash Royale, etc.) all go under the single `gaming` section.

## Gaming sources

- Prefer official game updates from [Dota 2](https://www.dota2.com/news/updates), [Counter-Strike](https://www.counter-strike.net/news/updates), and [Clash Royale](https://supercell.com/en/games/clashroyale/blog/). For esports and independent context, consider HLTV, Liquipedia, Esports.gg, Eurogamer, and PC Gamer.
- When publicly accessible, check [@DOTA2](https://x.com/DOTA2), [@CounterStrike](https://x.com/CounterStrike), [@ClashRoyale](https://x.com/ClashRoyale), and [@HLTVorg](https://x.com/HLTVorg). Treat posts as leads; confirm claims against official announcements or reliable reporting where possible, verify dates, link the specific source, and distinguish reports from confirmed news.
- Do not bypass login walls or fabricate posts. If an account is inaccessible, use other sources and disclose the limitation when relevant. Do not publish an empty gaming edition when no substantive recent news is found.

## Adding a new section (no code change)

1. Create `web/data/<section>/index.json` (start with `{"editions": []}` if empty) and day files as needed.
2. Add an entry to `web/data/sections.json`:

```json
{
  "sections": [
    { "id": "tech", "label": "Tech", "rule": "Today's Tech Briefing" },
    { "id": "gaming", "label": "Gaming", "rule": "Today's Gaming Briefing" },
    { "id": "ai", "label": "AI", "rule": "Today's AI Briefing" }
  ]
}
```

`id` must be lowercase letters/digits with single hyphens (no spaces/slashes). Order in `sections.json` determines tab order; the first section is the default.

## Publishing a daily briefing

1. Write `web/data/<section>/YYYY-MM-DD.json` (one file per day, year-first date).
2. Add/replace that edition at the top of `web/data/<section>/index.json`.
3. Commit and push to `main`. The GitHub Actions workflow redeploys automatically. Never commit secrets.

`edition_date` is the unique key within a section: rerunning the same date overwrites that day's file and replaces its index entry.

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

- Keep the existing UI design unless asked: centered single-column content, theme toggle top right, section tabs from `sections.json`, no sidebar, Today's Tech Briefing/Today's Gaming Briefing label left, sticky Archives top right, footer message moved to header.
- No API URLs, repository secrets, database, extra dependencies, or build tooling needed.
- Avoid adding extra files or bloat to the repo.
