# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

> This is the single source of truth. `CLAUDE.md` is a one-line `@AGENTS.md` import (Claude Code reads CLAUDE.md, not AGENTS.md, and expands the import in place at launch); every other agent reads this file directly. Put shared guidance here; add Claude-only notes below the import line in `CLAUDE.md`.

## Commands

```bash
npm run dev          # Vite dev server on :5173 (proxies /graph, /recall, /memory, /stream, /health to :8001)
npm run dev:all      # Dev server + iPhone hand-tracking bridge together (scripts/dev-all.mjs)
npm run build        # typecheck + Vite build → dist/
npm run start        # Serve dist/ via server.mjs on :3000
npm run lint         # ESLint
npm run typecheck    # tsc -b only
npm run seed         # Seed local DB with test data
npm run seed:reset   # Reset + re-seed
```

Run `node --test` for the connection tests. They mock API calls and need no credentials.

## Architecture

**Stack:** React 18 + TypeScript + Vite SPA. Three.js/R3F for 3D rendering. TanStack Query for data fetching. Tailwind + Radix UI for UI. d3-force-3d for physics simulation.

**Backend dependency:** The app calls a separate AutoMem API (default `http://localhost:8001` in dev). All API calls go through `src/api/client.ts`. Which server and which token it uses are decided together by `resolveConnection` in `src/lib/connection.ts`, from the URL (`?server=`, `?token=`, `#token=`) and the saved pair (`localStorage` `automem_server` / `automem_token`). The rule: a `?server=` link applies only when the same link carries its own token, and then with that token only. A saved token goes to its saved server, or to the page's own origin when embedded or when no server is saved, and a `?server=` never redirects it. The connect form shows a link's server as text and never fills the field from it; embedded, its server is the page origin and is read-only. Do not read those URL params or storage keys anywhere else to build a request. The `TokenPrompt` component gates the whole app until a token is stored. Endpoints used: `GET /graph/snapshot`, `GET /graph/neighbors/{id}`, `GET /graph/stats`, `GET|PATCH /memory/{id}`, `GET /recall`, `GET /stream` (Server-Sent Events), `GET /health`.

**Two deployment modes:**
- Standalone: served at root `/`, token entered via UI
- Embedded: served under `/viewer/` on the AutoMem API origin, token passed via URL hash `#token=xxx`

**Completeness model — focus-and-expand (the central data decision):**
A store can hold 10k–50k memories, and the physics simulation runs on the main thread (the scaling wall around 2k+ nodes). The server will return up to 50,000 rows from `/graph/snapshot` (and treats `limit=0` as "everything"), so the size is a **client-side** choice: `DEFAULT_OVERVIEW_SIZE = 2000` in `src/api/client.ts`, or what the user picked under Settings, "Memories to show" (500 up to All, remembered per browser in `localStorage.automem_snapshot_cap`; `?cap=` sets it for one visit). Above 3,000 memories the layout takes one step per frame instead of three and estimates repulsion more coarsely, so the page responds while it settles (`LARGE_LAYOUT` in `useForceLayout`). By default the app does **not** try to load everything. Instead:
1. `useGraphSnapshot` (TanStack Query) fetches a bounded **overview** snapshot.
2. `useExpandableGraph` is a reducer holding a **live, growing in-memory graph** layered on top of that immutable snapshot. Clicking/searching a node fetches its neighborhood via `/graph/neighbors/{id}` and **merges** it in. Completeness comes from reachability-by-exploration, not from one giant load.
3. `useLiveActivity` feeds the same reducer from the server's activity stream through its `append` action: a memory stored while you watch is fetched as a full record and appended, and new links are appended as edges. `append` is never undoable and clears a pending expansion undo (it lengthens the tail, so removing that expansion would no longer be a suffix removal). Live growth stops a little above the chosen size, or above the default when that is more.
4. Invariants of that reducer (violating them teleports or collapses the graph): **append-only** — existing node array indices never move, and the node objects of memories that stay are passed through untouched, never copied: `useForceLayout` tells an append or an undo from a new overview by object identity, and lays the whole graph out again when it cannot; **dedupe by id**; **reset on snapshot-identity change** (new overview size/filter collapses expansions back to the overview — a documented v1 limitation); **every merged node is normalized** to a full snapshot shape so a NaN importance/undefined radius can't poison `forceCollide` / seed math / time-travel scans.

Design rationale lives in `docs/superpowers/specs/`.

**Render data flow:**
1. Snapshot + expansions produce a `GraphSnapshot` (`nodes[]`, `edges[]`, `stats`, `meta.type_colors`).
2. `useForceLayout` runs the d3-force-3d simulation, mutating node x/y/z **in place**; call `reheat()` to restart it. Once it has settled, an append does not run it: `lib/placeNewcomers.ts` finds a spot for the newcomers only, in one synchronous step, and every other memory keeps its position to the bit. Undoing an expansion and links that come or go move nothing. An append that lands while the layout is still settling joins the simulation instead. Memories keep apart by the size they are drawn at.
3. `GraphCanvas` renders the positioned nodes/edges with R3F (`@react-three/fiber`) plus postprocessing bloom/vignette.

**Activity and the glow grammar:**
Light means *important or active*, nothing else. Resting brightness and the halo are a function of importance only, measured against the loaded overview's own range (`relativeImportance`, then `restingBrightness` and `restingHalo`, all in `lib/importanceScale.ts`): a real store's overview is its top slice, so the raw 0..1 value is nearly flat. The halo is drawn by `lib/nodeHalos.ts` in the memory's own colour. Do not leave it to the bloom pass: bloom starts at a level of luminance, so the hue would decide who glows. Size is a function of connections only: how many other loaded memories a memory links to, `PRECEDED_BY` left out because it only says what came next in time (`lib/connectionScale.ts`). The server's `node.radius` is importance again, so never size anything by it: whatever sits around a memory takes `drawnRadius`. The reducer records what both are measured against at `reset` (`overviewImportance`, `overviewConnections`), and `App` cuts the top of the importance range at the max-importance filter; nothing else may change either, so exploring never rescales the scene. A memory that gains links grows, and only that one. No filter or toggle changes a size. Anything brighter is either a transient flash from the activity bus or an interaction highlight that lasts as long as the interaction (hover, selection, path, search spotlight, arrival). Do not spend brightness on anything else (recency, hue, decoration) without also changing `Legend.tsx`, which is the written form of that rule.
- `src/lib/activity.ts` is a module singleton holding node fires (a soft rise, a slow decay), one-way edge pulses, link traces (the light a dot leaves on its link), growth (a new link is drawn only as far as its dot has come) and births (when a memory that joins the graph starts to grow in). Event sources write to it; the render loop reads it once per frame. Nothing about an individual event goes through React state.
- Register a birth or a growth BEFORE the graph is given the memories or links it belongs to (`activity.bear`, `trace: { grows: true }`), so the first frame that has them already waits. `grows` is only for a pair with no other link between them, or the link that was there would vanish and draw itself again. Losing either is harmless: what the bus does not know is simply there.
- `src/lib/choreography.ts` stages the sequences built on it: the hop ripple, the path pulse and an expansion. The pace is meant to feel grown: nothing leaves a memory before the light has reached it, no two links take quite the same time (varied by id, so it repeats), and what was travelled stays lit.
- Five sources drive it: the click ripple, the found-path pulse, an expansion from the inspector and the flash of your own search's best results (all in `App.tsx`), and the live stream (`useLiveActivity`), recalls included.
- A selected memory's links are not lit by `BatchedEdges`. The ripple lights them and leaves its traces on for as long as the memory is selected, three hops out and dimmer by hop, with the links among the memories it reached. When the links in view change, `syncRipple` lights the difference without running the wave again.
- Names are drawn over the nodes (`lib/overlayLabels.ts`: the material, the draw order and the screen boxes they keep out of). `NodeLabels` always names the selected and the hovered memory, and nearby ones only where there is room. Whatever owns a text gives it its own `overlayTextMaterial.clone()`, never the shared one: troika keeps every derived material on its base. What is drawn on top gets the click: `pickTarget` takes a cluster name before any node.
- Memories are drawn exactly where the layout puts them. Do not shift one in the shader or the instance matrix: its links, ring and label would stay behind.
- `ActivityPulses` draws the travelling dots and samples the same curve as `BatchedEdges` through `lib/edgeArc.ts`. Change the edge curve in that one place.
- A dot is only drawn along an edge that is drawn. `Scene` builds `drawnPairs` with the same visibility rules `BatchedEdges` uses (relationship toggle, time travel, tag filter). The toggle rule is one function, `isRelationVisible` in `lib/edgeStyles.ts`. Time travel and the tag filter are still written out in `BatchedEdges`, `drawnPairs` and the ripple in `App.tsx`: change those together.
- The ripple, the selection highlight (`focusStates`, `connectedIds`) and Find Path also follow only the types that are shown, through the same `isRelationVisible`. Lighting by shared entity tags is not about links, so the toggles do not touch it. The layout and semantic clustering get the unfiltered edges, so a toggle does not move the scene.
- The stream (`src/api/stream.ts`) is a `fetch` body reader, not `EventSource`, so the token stays in the `X-API-Key` header. It has no event ids and no replay: treat it as a live view, never as a log to reconcile state from.
- The stream is owned by `LiveActivityPanel`, not `App`: ticker state changes several times a second on a busy store and must not re-render the canvas tree. The connection stays open across overview reloads; scene changes wait until the reducer holds the new graph.
- `Expand into graph` plays like a recall (`stageExpansion`): the scene steps back and the memories light one after another with their names, each as its link reaches it. Its names show whatever the ticker's text switch says, because the user asked for these memories.
- Pause freezes the ticker and the scene. Events are held, and live animation already on screen stops in place: everything the stream fires carries one of `LIVE_GROUPS` (`LIVE_SPOTLIGHT_GROUP` for the event that has the scene, `LIVE_GROUP` for what comes into the graph), and the bus holds those groups' clocks until resume. A ripple or path pulse started meanwhile still plays. A live arrival's grow-in waits with them. The layout is not frozen. Read a fire's or pulse's time through `activity.timeFor`, never straight off `performance.now()`.
- Memory text in the ticker is masked by default and the reveal is remembered for the server it was switched on for, until it is switched off or the user signs out (`SHOW_TEXT_KEY`); another store always starts masked. The same switch names what a live event lights on the graph (`RecallTitles`, through `activity.titles`), because it comes up unasked.
- Every live event plays the same way (`useLiveSpotlight`, staged by `playLive` in `lib/choreography.ts`): the rest of the scene dims for a few seconds and the drawn memories the event is about light up, all equally bright, with their names. Which ones those are is `eventSubject` in `lib/streamEvents.ts`, and nothing else: links that enrichment adds later just draw themselves in. A new kind of event gets a case there, not an animation of its own. Only an event about one link sends a dot, along that link.
- What an event does to the graph never waits for that show. `useLiveActivity` appends the memory or link at once and only tells the bus how it comes in (`bear`, `grow`); the show waits up to three seconds for a new memory to be drawn, and for the event before it to have been seen. One that is drawn later than that only flashes.
- `memory.recall` stream events name their first 25 results (`result_ids`, in the order returned), and the ticker row counts the ones that are drawn. A recall never loads anything by itself: clicking the row opens it (`useOpenRecall`), which can load the rest through `/graph/neighbors`. Never use `/recall` or `GET /memory/{id}` for that, both mark memories as accessed. An older server sends no ids, and the row is then only listed.
- A live event never dims the scene late (after a pause or an overview load), over a search or a path, when it would have to wait more than ten seconds for its turn, or while the user is busy with a selection or an opened recall. A recall is then listed only; the memories of any other event still flash where they are. Once the user has left the app alone for ten seconds (`lib/userIdle.ts`; moving the pointer does not count) it does play over a selection or an opened recall: the viewer is meant to be left open and watched. The next thing they do stops it there, what is still waiting included; only the Pause button keeps it, to look at. The viewer's own searches come back on the stream too: `lib/ownRecalls.ts` recognises them so they are labelled and not played twice.
- That dim is a `Backdrop` on the activity bus, not the search spotlight: it is read per frame (`recede`, `litLevel`), so an event never re-renders the canvas (`RecallTitles` renders itself, nothing above it). Whatever else gives off light in the scene (nodes, links, the cluster haze and names) has to follow `recede` too. A cancelled backdrop eases out on the real clock, because its group may be held by Pause and the scene must not stay dark. When the next event starts, the one before hands over for good (`handover`), flashes included: two sets lit at once would not show which belong together.
- Links between two memories that are lit together light up in place (`useLitLinks` in `GraphCanvas.tsx`), only ones already drawn. Never send a dot along those of a recall: it did not travel there.
- Every row that can be clicked is a toggle, and at most one is pressed. A row that names a memory is known by its `key`, not by the memory, and lets go as soon as that memory is no longer the selection. Pressing it for a memory that is selected already bumps `selectionReplay` in `App`, which plays the ripple again.
- `lib/eventDetails.ts` writes the tooltip of every ticker row: what the event says (for a recall its request, `params` when the server sends it, else the short fields) and the text of its memories. It never fetches: the text is the loaded one, else the preview the event came with (the preview first after a change of text). It is fitted into 1,000 characters, because browsers cut a longer native tooltip off at its end. Each line is marked private or not when the event arrives. Memory text, tags and any unknown parameter count as private, so a new one can never show text while it is masked.
- The hop ripple is graph reachability, not a picture of how recall works; keep its caption honest.
- Your own search is different: its `/recall` response names its results. The search spotlight is exactly those that are drawn (loaded text matches stand in only while the search is loading or has failed), and the best few flash once in rank order, all equally bright, with no dots between them. `lib/recallExplain.ts` turns the same response into the "why recalled" breakdown. The server does not send its score weights, so that module works them out from the scores and draws nothing it cannot reproduce. Reuse the search's response; never call `/recall` again to explain a result (every call marks its results as accessed).

**Key component / hook roles:**
- `App.tsx` — root state owner (~1k lines); all filter/force/display config and the gesture toggle live here and pass down
- `GraphCanvas` — the Three.js scene; exposes `onReheatReady` and `onResetViewReady` callbacks to give the parent imperative handles
- `useExpandableGraph` — the append-only in-memory graph that merges expanded neighborhoods (see invariants above)
- `usePathfinding` — derives the paths from the two picked memories, the loaded edges and the relationship toggles, so hiding a type reroutes and showing it brings the path back. Ignores time travel and the tag filter on purpose (the time travel set is new on every playback frame)
- `useLiveActivity` — subscribes to `/stream`, turns events into ticker rows and appends new memories/links
- `useLiveSpotlight` — decides when a live event may dim the scene and light its memories, and plays it
- `LiveActivityPanel` — mounts `useLiveActivity` and the ticker; owns pause / reveal / collapse state and which memory row is pressed
- `ActivityTicker` / `Legend` — the live activity overlay (top-left) and the glow-grammar key (top-right)
- `useOpenRecall` / `RecallCaption` — a recall opened from its ticker row: lights its memories through the search spotlight and loads the missing ones on request
- `SearchResultsList` / `RecallBreakdown` — search results with a score bar per row, and the inspector's "Why it was recalled" section
- `NodeLabels` / `ClusterLabels` — names of memories and of clusters, placed per frame through refs; they share `LabelBoxes` so they stay off each other
- `useForceLayout` — wraps d3-force-3d; mutates node x/y/z in place; `reheat()` restarts the sim. The simulation's own alpha is the one record of how settled the layout is: leave it at 0 when nothing should run
- `lib/placeNewcomers.ts` — places memories that join a settled layout; pure and deterministic. It also holds the link length and collide radius rules the simulation uses, so change them there
- `usePositionInterpolation` — index-keyed Float32 position buffers. When the set of nodes changes, drawn positions carry over by id and newcomers start where the layout put them
- `Inspector` — right-side resizable panel (react-resizable-panels); collapses when `selectedNode` is null
- `SettingsPanel` — right-docked drawer for force physics, display, clustering, relationship visibility

**Hand gesture system:**
Always available at runtime — toggled by a UI button into `gestureControlEnabled` state in `App.tsx` (there is **no** build-time env var or constant gate). Source is MediaPipe Hands by default, with an optional iPhone LiDAR bridge over WebSocket (`scripts/hand-tracking-server.js`, default `:8766`, launched alongside the dev server by `npm run dev:all`). When the toggle is off, hand components still mount but are inert.

**Path aliases:** `@/` → `src/`

## Environment Variables

Copy `.env.example`. Key vars:
- `VITE_API_TARGET` — backend URL for the dev proxy (default `http://localhost:8001`)
- `VITE_BASE_PATH` — set to `/viewer/` when deploying as a subpath (e.g. embedded in AutoMem API)

The dev server proxies `/graph`, `/recall`, `/memory`, `/stream`, and `/health` to `VITE_API_TARGET`.

## Production Server

`server.mjs` is a zero-dependency Node.js HTTP server (no Express). Serves `dist/` with:
- `Cache-Control: immutable` for `/assets/*`
- SPA fallback to `index.html` for all non-asset routes
- Configured via `PORT` and `HOST` env vars

## CI / Release

- `ci.yml`: `npm ci → lint → connection tests → build` plus a smoke check on cache headers.
- Release Please (`release-please.yml`) manages version bumps/changelog from conventional commits — **never** manually bump `package.json` version.
- `docs-dispatch.yml`: runs once per release (the `docs-dispatch` job in `release-please.yml` calls it after a release is created) and dispatches a `docs-update` event to `verygoodplugins/automem-website` for files mapped in that repo's `file-doc-map.json`, diffed against the previous release tag. Docs on automem.ai follow published releases, not every push to `main`. A manual run documents a given release tag (the latest by default).
- `docker-build.yml` builds the container. Source-linked Railway services build the root `Dockerfile`, which Railway detects. The health check path (`/`) and restart policy are set on the Railway service, not in this repo. Do not add `railway.toml` or `railway.json`: Railway stops reading them on 2027-01-01.
