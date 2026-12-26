# AutoMem Graph Viewer: Live Pulse

> Design spec for steps 1 to 3 of the December 2026 "make it feel like a brain"
> build order. Written alongside the implementation on `feat/live-pulse`, so it
> describes what was built and why, including the calls made without asking.

## Context

The viewer drew a memory store as a static constellation. Three things were
missing for it to read as something alive:

1. **Light meant nothing in particular.** Node brightness was importance, plus a
   7-day "recent" shimmer, plus whatever hue happened to bloom. A viewer could
   not tell why a node glowed.
2. **Nothing travelled.** Selecting a memory dimmed everything outside three
   hops, but there was no sense of direction or reach. Find Path drew a static
   trace.
3. **The scene never changed on its own.** The store is written to all day by
   agents. The backend already publishes that activity on `GET /stream`
   (Server-Sent Events) and the viewer ignored it.

## Goals

- One rule for light: **a node glows because it is important or because it is
  active right now.** Nothing else spends brightness.
- One animation primitive for "something just happened to this memory", used by
  every source of activity.
- Selecting a memory shows how far its links reach, one hop at a time.
- The production store's stores, links, updates and recalls show up while they
  happen: a ticker, new memories appearing in the scene, new links drawing in.

## Non-goals

- Lighting the memories a recall returned. `memory.recall` carries a truncated
  query and a result count, no ids. Needs a backend change (see Follow-ups).
  Built since: `2026-12-25-live-recalls-design.md`.
- Removing deleted memories from the scene. The graph is append-only.
- Replay, gap detection or state reconciliation. The stream has no event ids.
- A new renderer. WebGPU/TSL and moving the simulation off the main thread are
  later steps in the build order.

## Anti-goals

- **Faking recall.** The hop ripple is graph reachability. Recall is vector and
  keyword seeding with at most one optional hop. The ripple is captioned as
  links, never as "how recall works".
- **Leaking memory text.** This viewer gets screen-shared and recorded. Memory
  previews and search queries are masked until asked for.
- **An always-on stream that can walk the graph past what the simulation can
  hold.** Live growth is bounded.
- Motion nobody can stop. The stream has a pause, and `prefers-reduced-motion`
  removes travelling dots and the swell.

## Approaches

### Animation layer

| | Approach | Trade-off |
|---|---|---|
| **Picked** | Module-singleton bus (`src/lib/activity.ts`) written by event sources and read once per frame inside `useFrame` | Zero React renders per event. Plain JS on the CPU, one Map lookup per node per frame while anything is firing. Same pattern as `soundManager`. |
| Rejected | React state or props per event | A burst of stream events would re-render `App` (about 1.6k lines of state) per event. The ticker's own state lives in `LiveActivityPanel` for the same reason. |
| Deferred | Per-instance "fired at" attribute with the envelope computed in the shader | Best at 10k+ nodes, but it means reworking the instanced material's `onBeforeCompile`. Belongs with the WebGPU/TSL step. |

### Live transport

| | Approach | Trade-off |
|---|---|---|
| **Picked** | `fetch()` and read the body as a stream, token in the `X-API-Key` header | Works with the server as it is (CORS already allows the header). Reconnect and parsing are ours to write: about 180 lines in `src/api/stream.ts`. |
| Rejected | `EventSource` | Cannot set headers. The only way to authenticate it is `?api_key=` in the URL, which puts the token in server and proxy logs. |
| Rejected | Poll `/graph/snapshot` and diff | No new code path on the server, but coarse, expensive at 2,000 rows, and blind to recalls and to which link was just made. |

### How a new memory enters the scene

| | Approach | Trade-off |
|---|---|---|
| **Picked** | On `memory.store`, fetch `/graph/neighbors/{id}` and append the full record. Fetch again after `enrichment.complete` to pick up its links. | One extra GET per store. The node is always a real record, so nothing needs upgrading later. |
| Built, then dropped | Append a preview from the event's 100-character `content_preview`, swap in the full record later | Instant, but the swap needs an in-place replace in an append-only reducer, and the layout cache (keyed on a sampled id signature) never noticed it. Too many moving parts for about 200 ms. |

## Design

### The activity bus (`src/lib/activity.ts`)

Two shapes:

- **Node fire.** Brightness rises in 90 ms and decays exponentially with a
  900 ms time constant (the calcium-imaging envelope: fast attack, slow decay).
  Pruned after 4.2 s. Overlapping fires add, capped at 1.6.
- **Edge pulse.** A dot travels one way along an edge and fires the node it
  lands on. 400 pulses at most. At the cap a new pulse draws no dot, but its
  target still fires.

Fires and pulses can be scheduled in the future (`delayMs`), which is how a
ripple is staged, and tagged with a `group` so a whole staged animation can be
cancelled. Cancelling drops what has not started yet. A node that is already
lit decays on its own, it never snaps dark. `rippleFrom()` and `pulsePath()` are
built on those two calls. A ripple may use 80% of the pulse pool (106 dots per
hop), and a hop that reaches more than 150 memories flashes them dimmer.

### Glow grammar (`GraphCanvas.tsx`, `Legend.tsx`)

| Channel | Means |
|---|---|
| Colour | Memory type |
| Size | How many other loaded memories it links to, `PRECEDED_BY` left out (`lib/connectionScale.ts`). |
| Resting brightness and halo | Importance relative to the loaded overview, `t` in 0..1 (see below): `0.5 * 3.8^(t^0.8)` for the light, `t^2` for the halo. |
| Flash (white-hot, small swell) | Active right now |
| Bright pulse (a travelling dot) | Direction of travel along a link |
| Dimmed | Outside the current search, filter or selection |

**Importance is relative to what is loaded.** The first run against a real
store showed why the raw value cannot be used: the overview is the top slice
by importance, and 2,000 memories out of 14,848 all sat between 0.90 and 1.00
(1,419 of them at exactly 0.90). On the raw value every node was the same size
(radius 1.85 to 2.0) and the same brightness (1.65 to 1.9). So the scale is the
overview's own range (`lib/importanceScale.ts`): its lowest importance maps to
0, its highest to 1, linearly. The reducer records the range at `reset`
(`overviewImportance`), so an expansion or a live arrival is placed on the
same scale (clamped) and never rescales the scene. `App` cuts the top of the
range at the max-importance filter, because that filter is applied in the
client and never resets the reducer. A range narrower than 0.02 draws
everything mid-scale. The legend says "Importance in view". The selection
ring, its halo, the frontier ring and the hand-tracking pinch ring are sized
from the node as drawn.

The 7-day recency shimmer is gone. Recency is now shown by the node actually
firing when it is stored. Hover, selection, path and arrival highlights are
interaction states. They never make a node darker than its resting brightness,
and stacked highlights are capped (`MAX_NODE_GLOW = 6`) so an important,
selected, firing node does not blow out the bloom.

**Changed 2026-12-26.** Size used to be importance too, at `0.7 + 0.6 * t`. On
the real store that said the same thing twice and said it weakly: 1,419 of 2,000
memories share one importance. Links vary far more, so size now shows those. The
halo used to be left to the bloom pass, which starts at a level of luminance: at
full importance an amber glowed and a blue, violet, indigo or pink did not. It is
now drawn in the memory's own colour (`lib/nodeHalos.ts`).

The legend is the written form of this table. If `GraphCanvas` spends brightness
on anything else, the legend is wrong. Change them together. A dot moves along a
link only for a hop ripple, a found path or a live event: the older ambient edge
particles, which drifted along links and meant nothing, were removed (#33).

Fixed in passing (#34): a node hidden by time travel is animated down to scale
0, and the buffer was read as `scale || 1`, so a node that landed on exactly 0
popped back to full size. It now reads `?? 1`, and the per-frame lerp factors
are clamped so a slow frame cannot overshoot.

### Pulses (`src/components/ActivityPulses.tsx`, `src/lib/edgeArc.ts`)

One pooled `THREE.Points` (8 points per pulse: head plus a fading tail), additive
blending, drawn in world units so the head scales with zoom. Positions come from
the same index-keyed interpolation buffer the nodes and edges use, and the same
bezier control point as the drawn edge (`edgeControlPoint`, extracted from
`BatchedEdges`), so a pulse rides the curve that is on screen.

A dot is only drawn along an edge that is drawn. `Scene` builds `drawnPairs`
with the same three rules `BatchedEdges` applies (relationship toggle, time
travel, tag filter) and the pulse renderer checks it per pulse. A pulse whose
edge is hidden still lands and fires its target. If the edge rules change,
change `drawnPairs` with them.

In performance mode the canvas renders on demand. The pulse component subscribes
to the bus to wake the loop and keeps it awake until the bus is idle.

### Hop ripple and path pulse (`App.tsx`)

- Selecting a memory runs `rippleFrom(id, drawnEdges)`: breadth-first over the
  edges that are actually drawn (relationship toggles, time travel and tag
  filter applied, same rules as the edge renderer), three hops, 420 ms per hop.
  A caption reads `Links from here · hop 1: 4 · hop 2: 13 · hop 3: 9`.
- A found path gets one pulse from source to target. Stepping to an alternative
  path runs it again.

### Live wire (`src/api/stream.ts`, `src/hooks/useLiveActivity.ts`)

Stream client: reconnects with backoff (1, 2, 5, 10, 30 s), resets the backoff
only after bytes arrive, and treats 75 s of silence as a dead connection (server
keepalive is 30 s). The silence timer starts before the request, so a connection
that is accepted and never answered cannot hang. It stops for good on 401/403
("Not authorised"). It also stops on 404/405/non-SSE 200 ("Unavailable"), but
only if the stream has never worked in this session. After it has, those
answers are a deploy or a proxy hiccup and it keeps retrying.

The server sends nothing, headers included, until the first event or its 30 s
keepalive. On a quiet store the status reads "Connecting" for up to 30 s while
the viewer is in fact subscribed. No event is lost. The ticker says so in its
help line. The fix is one line on the server (automem#330).

| Event | Ticker | Scene |
|---|---|---|
| `memory.store` (single) | Stored · type · importance · ms | Fetch the record, append it, flash it. Re-wire after `enrichment.complete` (fallback: 6 s). |
| `memory.store` (batch) | Stored · N memories | Fetch each id (the server sends at most five) and append what passes the filters. |
| `enrichment.complete` | none | Re-fetch that memory's neighbourhood. New links draw in with a pulse. |
| `memory.associate`, both ends in view | Linked · relation · strength | Append the edge, pulse from the first memory to the second. |
| `memory.associate`, one end in view | Linked | Fetch the other end and append it beside the one in view, then pulse in the event's direction. If the fetched neighbourhood leaves the link out (the server returns at most 100 neighbours of a hub), the link is drawn from the event. |
| `memory.associate`, batch with `count: 0` | none | Nothing. |
| `memory.update` / `memory.delete` | Updated / Deleted | Flash if in view. Deleted nodes stay until the next overview load. |
| `memory.recall` | Recalled · N results · ms. The query is masked like memory text. A recall with no query says "no query" instead of showing a masked bar. | Nothing. No ids to light. (Since then the event names its results: see `2026-12-25-live-recalls-design.md`.) |
| `consolidation.run` | Consolidated · task, or "Consolidation failed" when the event carries `success: false` | Nothing. |

Rules that keep it safe:

- Arrivals honour the overview's server-side filters (minimum importance,
  types). They are checked against the fetched record when it lands, not only
  against the event.
- Each wiring pulls at most 4 out-of-view neighbours. The cap is absolute:
  `getSnapshotCap()` (2,000 unless overridden) plus 300 nodes and no more
  neighbours are pulled, plus 600 and a new memory is listed but not drawn.
  Memories still on their way count against it, and the ceiling is checked
  again when a record lands: a manual expansion can use the room up in between.
- At most 4 `/graph/neighbors` requests are in flight. The rest queue.
- Requests to wire the same memory merge. A later one never cancels or
  postpones an earlier one.
- A wiring only adds a memory that was just stored or just linked to something
  in view. A plain re-wire never brings back a node the user removed with Undo:
  the ids an Undo removes are remembered (500 at most) and skipped when
  neighbours are pulled. A new link event that names one adopts it again.
- A linkless arrival is seeded beside a memory of its own type, so it shows up
  in its cluster instead of on the far side of the graph.
- Everything is additive and idempotent. A missed event means a memory shows up
  on the next reload instead of live.
- The stream stays connected across overview reloads (a filter or size change).
  While the new overview loads the ticker keeps listing, and scene changes wait
  (up to 100 events) until the reducer holds the new graph. Anything in flight
  for the old graph is dropped. "Holds the new graph" is read off the reducer:
  it exposes the snapshot it was last reset from (`graph.source`), and the scene
  is current when that is the snapshot on screen. An earlier check based on
  array identity never settled after Live was toggled off and on. `graph.source`
  is null while no overview is loaded, so a cached overview that comes back
  unchanged (a filter changed and changed back inside the 30 s stale time)
  still waits for its reset.

Pause freezes both halves. Events are held (200 at most, the ticker shows
"200+" past that) and replayed in order on resume with the time they actually
arrived. Live animation already on screen stops where it is. Everything the
stream fires carries the `live` group, and the bus holds that group's clock
(`holdGroup`, `releaseGroup`): a dot stays on its edge, a lit memory holds its
level, a staged fire stays staged, and all of it carries on from the same
point on resume. A ripple or path pulse started during the pause is another
group and plays normally. Two things are not frozen: the layout keeps
settling, and a memory drawn in the last 1.5 s before the pause finishes
growing in (that grow-in is shared with manual expansion and runs on the wall
clock). A wiring that comes due or lands while paused is parked and runs on
resume, and so do events parked behind an overview reload. Enrichment progress
is not a row, so it is not held as an event. An `enrichment.complete` that
arrives during a pause is remembered by id (200 at most) and applied after the
replay, so a memory drawn just before the pause still gets its links. A row
still inside the 200 ms batching window when Pause is pressed waits for resume
too, so the list never moves once it says Paused.

### Reducer (`useExpandableGraph.ts`)

New `append` action for live arrivals. Same invariants as `expand` (append-only,
dedupe by id, every node normalized). It is never undoable, and because it
lengthens the tail it clears any pending expansion undo: removing that expansion
would no longer be a suffix removal. The Undo toast comes down with it.

`append` drops an edge whose endpoints are not both in the graph, and
`undoLast` now also drops any edge touching a removed node. A live link to an
expansion node would otherwise outlive the node.

The state also carries `source`: the snapshot object the graph was last reset
from. `useLiveActivity` compares it with the snapshot on screen to know the
reducer has caught up after an overview reload. A `detach` action clears it
when the overview goes away. Nodes and edges stay as they are.

Layout (`useForceLayout.ts`): nodes joining an existing layout can anchor to a
node seeded earlier in the same batch, a gentle append carries on from the
simulation's current heat instead of cooling a layout that is still settling,
and the anchor-less fallback is a random point on the importance shell (the
Fibonacci index put every late arrival at the same pole).

### Ticker and legend

- Ticker, top-left: status dot, reveal-text toggle, pause, collapse. Newest
  first, 30 rows. Rows that name a memory that is drawn (in view, not hidden by
  time travel) select it on click. Deleted rows never do.
- The list is a focusable log region that scrolls. Arrow, Page, Home, End and
  Space pressed inside it scroll the list and are not passed on to the app's
  node shortcuts.
- The mask covers the ticker only. Node labels on the canvas, the inspector and
  the breadcrumbs show memory text as they always have.
- Kind is a monochrome icon plus a word. Colour stays reserved for memory type.
- Legend, top-right, collapsible, state persisted. On a canvas too narrow for
  both (under about 564 px) it wraps under the ticker.
- `LiveActivityPanel` owns the stream hook and the ticker's state, so a stream
  event re-renders the ticker and nothing else.

## Calls made without asking

1. **Live is on by default**, with a header toggle (persisted). The alternative
   was opt-in. On by default is the point of the feature. The stream is read
   only and the toggle is one click.
2. **Memory text is masked by default** (grey bar), with an eye toggle. The
   reveal lasted for the session at first. It is now remembered for the server
   it was switched on for, until it is switched off or the user signs out: the
   list is meant to be left open and read. Another store always starts masked.
3. **The recency shimmer was removed**, not kept alongside. Two meanings for one
   channel is the thing being fixed.
4. **Ambient edge particles were left alone** in this change. They ignored the
   edge filters, floated off the curved links and switched off above 2,000
   links. The owner later decided to remove them (#33), so activity pulses are
   now the only dots that travel along a link.
5. **`consolidation.run` shows no timing or count.** The server's `elapsed_ms`
   for that event is wrong (automem#328) and `affected_count` is 0 for decay
   (automem#323).
6. Ticker rows select with the gentle camera re-target, not the search-result
   fly-in (which frames a just-landed node far too close).

## Known limits

- An updated memory flashes but keeps the colour, size and text it was loaded
  with until the next overview load. The reducer never replaces a node.
- A steady stream keeps the physics warm. Every arrival reheats the layout a
  little, so a busy store never fully settles.
- In tag or semantic cluster mode an arrival can rearrange cluster lobes.
- Several arrivals merged in one render can skip the arrival animation for all
  but the last batch.
- A selected node is drawn slightly forward, so ripple dots leave from just
  behind it. Older than this change.
- The stream holds one HTTP connection per tab. Over HTTP/1.1 that is one of
  the browser's six per origin.
- An overview refetch (an Inspector edit or delete invalidates the query)
  resets the graph to the new snapshot. Live arrivals that are not in it are
  gone until the next load. That is the reducer's reset rule, not new.
- A neighbour request that never answers holds one of the four slots until
  the browser or a proxy gives up. There is no client-side timeout, and the
  manual expand path has none either.
- The stream keeps the server and token it connected with. Changing them in
  another tab does not reconnect this one.
- Held live pulses keep their slots in the 400-pulse pool. A path found while
  a full pool is paused lights its nodes without travelling dots.
- The layout's collision radius uses the server radius, not the drawn one. A
  top-of-range memory is drawn at 1.3x. At the default settings there is room
  (collision is 2x the radius). With Node Size turned up to 2, two neighbouring
  top memories can overlap, where they used to touch.

## Verified, and not

Verified in the browser against a mock API with synthetic data (same payload
shapes as `automem/api/graph.py` and `stream.py` on `develop@18dfe82`): every
event type above, pause and resume (scene frozen for 9 s with a wiring due,
replayed rows keep their real age), reveal, masked default after reload,
reconnect after a drop, 401, 404 before and after the stream was live, a server
that sends no headers until the first event, a filter change with the stream
held open, the Undo toast retired by a live arrival, the legend wrapping at
522 px, ripple, path pulse, performance mode, a 40-store burst (57 neighbour
requests), Live toggled off and on followed by a store (216 to 217 in view), a
recall with no query, a failed consolidation, arrow keys inside the ticker list
leaving the selection alone, a pause taken right after a new memory was drawn
with its enrichment finishing during the pause (links drawn on resume), a link
drawn from the event when the neighbours response leaves it out (and not
doubled when it is there), a row caught in the batching window by Pause, a
filter changed and changed back during a slow overview load with a link
arriving in the gap (711 to 712 edges after the reset), and a link pulse
stopped 177 ms into its run by Pause, unmoved 3 s later while a ripple-group
fire kept fading, then finishing and lighting its target after resume.

Not verified:

- **The production stream, by me.** Testing there needs the real token. Jack
  ran it through the dev proxy against a 14,848-memory store: recalls listed in
  the ticker as they happened and 5 new memories were drawn (2,000 to 2,005 in
  view). Reconnects, pause and the caps were not exercised there.
- **Frame rate under load.** The test browser pane was backgrounded (1 fps
  timers), so no numbers.
- **Anything that needs frames**: where a linkless arrival lands, pulses hidden
  with their edge, the glow ceiling. Checked by reading the code.
- The node ceiling being re-checked at landing. It needs a graph 600 nodes past
  the cap. Checked by reading the code.
- `prefers-reduced-motion` was exercised by setting the flag, not through the
  OS setting.

## Follow-ups

- Backend: put result ids on `memory.recall` so a recall can light the memories
  it returned. This is the one change that makes "watch it think" true. Done
  (automem#339, `2026-12-25-live-recalls-design.md`).
- Backend: yield an initial `: connected` comment on `/stream` so headers go out
  at once (automem#330). Removes the 30 s "Connecting" on a quiet store.
- Backend: event ids plus a small replay buffer on `/stream`.
- Backend: real edge strength for machine-made links (automem#326). Until then
  every ripple treats them as 0.5.
- Viewer: step 4 of the build order (simulation off the main thread) before the
  live cap can be raised.
