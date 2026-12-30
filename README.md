# TL;DR

A source-linked tech briefing and edition archive.

| Path | Purpose |
| --- | --- |
| `web/` | Frontend HTML, CSS, and JavaScript |
| `build.cjs` | Builds the static site with its public Data API URL |
| `database/` | PostgreSQL schema, initial edition, and anonymous read grants |
| `writer.py` | Publishes a complete briefing from JSON |
| `tests/` | Frontend and writer tests |

For Render, set the build command to `node build.cjs` and the publish directory to `dist`. See the [frontend setup](docs/frontend.md) and [publishing guide](docs/writer.md).

`publish.py` is the legacy Markdown-to-HTML publisher. Use `writer.py` for the current site.
