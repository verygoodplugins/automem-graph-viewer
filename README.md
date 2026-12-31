# AutoMem Graph Viewer

Standalone graph viewer frontend/runtime for AutoMem.

This repository is the source of truth for the visualizer service. The `automem` API keeps `/viewer` compatibility routes as the canonical entrypoint: the API bootstraps users into this standalone app, preserves URL hash tokens, and passes `server=<automem-origin>` so the browser calls the AutoMem API instead of any Railway-private host. The viewer uses that `server=` together with the token from the same link (`#token=...`).

## Screenshots

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/img/graph-viewer-live-still.png">
  <img src="docs/img/graph-viewer-live.webp" alt="The graph grouped by entity. A live recall dims it and lights up the eight memories it returned, with their names. Then a new link is drawn between two of them">
</picture>

An agent recalls something and the memories it got back light up. Then it links two of them. Both show in the Activity list as they happen.

| Overview, semantic groups | Whole-store search, grouped by tag |
|---|---|
| ![Memories in clusters joined by a few links, with the live Activity list, the legend and the minimap](docs/img/graph-viewer-overview.png) | ![Search results with a score bar for each memory, and the matching memories lit in the graph](docs/img/graph-viewer-search.png) |

| Selected memory, grouped by entity | Settings, grouped by type |
|---|---|
| ![Selected memory with its links lit three hops out, and the inspector showing why the search recalled it](docs/img/graph-viewer-inspector.png) | ![Settings panel with the importance range, how many memories to show and the cluster modes](docs/img/graph-viewer-settings.png) |

Switch the grouping under Settings, Clustering. The memories in these pictures are made up.

## Requirements

- Node.js 20+
- npm 10+

## Quick Start

```bash
npm ci
npm run dev
```

Build and run production static server:

```bash
npm run build
npm run start
```

Open `http://localhost:3000`. If the FalkorDB browser already uses that port, run `PORT=3001 npm run start` and open `http://localhost:3001`.

On a fresh local production install the connect form suggests `http://localhost:8001`. Change it if your API runs on a different port. During development, keep the Vite address to use its proxy. Enter your AutoMem API token. The viewer checks `GET /graph/types` before saving the connection in this browser. Use the final API URL because requests carrying the token reject redirects.

## Environment

Copy `.env.example` and set values as needed:

- `VITE_API_TARGET=...` for local dev proxy target (optional)
- `VITE_BASE_PATH=/viewer/` when building for non-root subpath hosting (optional)

Production Railway deployments normally do not need viewer environment variables. The viewer stores only browser-side API config (`automem_server`, `automem_token`) and should never receive database credentials or Railway private-network URLs.

Do not set these on the production viewer service:

- `VITE_API_TARGET` - dev-server proxy target only; production browser API calls use `?server=<automem-origin>` together with a token in the same link (`#token=...`), or saved server config
- `VITE_BASE` - not used; the supported build-base variable is `VITE_BASE_PATH`
- `VITE_ENABLE_HAND_CONTROLS` - obsolete; hand controls are runtime UI state

## Deployment

- Recommended Railway source: `ghcr.io/verygoodplugins/automem-graph-viewer:stable`
- Fallback source-linked Railway builds: Railway detects and builds the `Dockerfile` at the repo root
- Railway service settings: this repo has no Railway config file, so set these on the viewer service in Railway, for image and source deploys alike:
  - Healthcheck path: `/` (Railway does not run a health check until you set one)
  - Restart policy: `On Failure` (Railway's default, with 10 retries, is fine)
  - Config File path: empty. If an older source-linked service still points to `/railway.toml`, clear it before deploying a commit without that file, or the build fails.
- Runtime server: `server.mjs` serves `dist/` with immutable cache headers on `/assets/*`

Recommended AutoMem Railway project layout:

| Service | Source | Public? | Notes |
|---|---|---|---|
| `automem` | `ghcr.io/verygoodplugins/automem:stable` | Yes | Owns auth, API routes, data access, and `/viewer/*` bootstrap |
| `automem-graph-viewer` | `ghcr.io/verygoodplugins/automem-graph-viewer:stable` | Yes | Static React/Three.js UI; no DB secrets |
| `mcp-automem` | `ghcr.io/verygoodplugins/mcp-automem:stable` | Yes | Remote MCP bridge for hosted clients |
| `falkordb` | `falkordb/falkordb:latest` | No | Private graph database |
| `qdrant` | `qdrant/qdrant:latest` or Qdrant Cloud | No/External | Vector store |

Set these variables on the `automem` API service after the viewer domain exists:

```bash
GRAPH_VIEWER_URL=https://<viewer-domain>
VIEWER_ALLOWED_ORIGINS=https://<viewer-domain>
```

Browser-to-API traffic must use the API public domain. Railway private domains are only reachable by Railway services, not by code running in a user's browser.

Keep the standalone viewer service served at `/`. Only set `VITE_BASE_PATH=/viewer/` when the built assets are actually served from the AutoMem API origin under `/viewer/`.

## CI and Release

- CI workflow (`.github/workflows/ci.yml`):
  - `npm ci`
  - `npm run lint`
  - `npm run build`
  - runtime smoke check (`/` and `/assets/*` cache headers)
- Release Please workflow (`.github/workflows/release-please.yml`):
  - manages version bumps/changelog/releases from conventional commits
- Docker Build workflow (`.github/workflows/docker-build.yml`):
  - publishes `latest` on `main`
  - publishes version tags and `stable` on release tags such as `automem-graph-viewer-v0.3.0`

## Conventional Commits

Use conventional commits for clean release notes:

- `feat:` -> minor bump
- `fix:` -> patch bump
- `feat!:` / `BREAKING CHANGE:` -> major bump
