# TL;DR

Source-linked daily briefings for multiple sections (Tech, Gaming, and future topics), stored as plain JSON files in the repo and deployed to GitHub Pages.

| Path | Purpose |
| --- | --- |
| `web/` | Frontend HTML, CSS, JavaScript, and daily JSON data in `web/data/` |
| `build.cjs` | Builds the static site into `dist/` (including `web/data/`) |

Data is split by section:

- `web/data/sections.json` — ordered list of sections/tabs (`id`, `label`, `rule`)
- `web/data/<section>/YYYY-MM-DD.json` — one day's briefing
- `web/data/<section>/index.json` — that section's editions, newest first (`edition_date`, `title`, `headlines`)

Currently `tech` and `gaming` exist. Gaming updates (Dota 2, CS2, Clash Royale, etc.) all live under the single `gaming` section. Adding a new section needs only a new folder with `index.json`/day files plus an entry in `sections.json` — no frontend code changes.

Pushing a new file triggers GitHub Actions to build and deploy the site.

Locally preview with `node build.cjs` then `python -m http.server 8765 --bind 127.0.0.1 --directory dist`.
