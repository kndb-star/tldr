# TL;DR

A source-linked daily tech briefing, stored as plain JSON files in the repo and deployed to GitHub Pages.

| Path | Purpose |
| --- | --- |
| `web/` | Frontend HTML, CSS, JavaScript, and daily JSON data in `web/data/` |
| `build.cjs` | Builds the static site into `dist/` (including `web/data/`) |

Each day is one file, `web/data/YYYY-MM-DD.json`; `web/data/index.json` lists all editions newest first with `edition_date`, `title`, and `headlines`. Pushing a new file triggers GitHub Actions to build and deploy the site.

Locally preview with `node build.cjs` then `python -m http.server 8765 --bind 127.0.0.1 --directory dist`.
