# Live recalls: the memories a recall returned light up

> Step 6 of the December 2026 build order. Follows the live pulse and why
> recalled specs. The behaviour below was approved before any code was written;
> the calls made while building are listed at the end.
>
> Since then every live event plays the way a recall does here: see "Every event
> plays like this" below. Where the text above it says a recall's flash, dim or
> names, the same now holds for a stored, linked, updated or deleted memory.

## Why

The live ticker says that an agent recalled something, but not what. The server
now names the memories (`result_ids` on `memory.recall`, automem#339), so the
scene can show which part of the store an agent just read.

Most of what a recall returns is usually not loaded. The overview is the top
slice by importance and recall ranks on much more than importance. A design that
only flashes what is loaded has to say how much it is leaving out.

## Goals

- Loaded results of a live recall flash, in the order the server returned them.
- The ticker row says how many of the results are in view.
- Clicking the row opens the recall: its memories stay lit, the rest dims, and
  the ones that are not loaded can be loaded.

Non-goals: explaining a recall made by an agent (the event has no scores),
replaying past recalls (the stream has no history), loading anything without
being asked.

Anti-goals: suggesting a recall travels along links, showing a query while text
is masked, growing the graph on every recall, motion while the user is looking
at something else.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **Picked** | Flash the loaded results, count the rest, load them on click | A whole recall can be seen when it matters. The graph grows only when asked. |
| Rejected | Count the rest and stop there | Smallest build, but many recalls would only ever show a part of what was read. |
| Rejected | Load the missing results of every recall | A memory popping in means "just stored or linked". This would blur that, use up the live growth limit and keep the layout moving. |

## Behaviour

**Flash.** Results that are drawn and not dimmed flash once, all equally bright,
100 ms apart, in the order returned. No dots travel: nothing moved along a link.
"Drawn and not dimmed" is one set, the same one the search spotlight uses: loaded,
under the max-importance filter, inside the time travel window, matching the tag
filter.

**The rest steps back.** While they flash, everything else dims to about a fifth of
its light: other memories, the web of links and the cluster haze. It holds for
2.5 s after the last flash, then eases back. The results stay as bright as search
matches meanwhile. Added after the first try on a real store, where a flash of 4
memories among 2,000 was easy to miss. With no result in view nothing dims.

**Links between results light up.** A link that joins two of the results glows once
both of its ends are lit, in its own colour. Only links that are drawn, so the
relationship toggles and filters apply. It glows in place and nothing travels
along it: it says two results are linked, not that the recall went that way.

**Titles.** With text shown in the ticker, each result is named on the graph as it
lights: its opening sentence, or its first words, at the same size at any zoom. In
the order returned, and one with no free spot is left out, not stacked on another.
An opened recall keeps its titles until it is closed. The ticker row names the
first three under the query. All of it hangs on the ticker's one switch, now
labelled "Show text": a recall comes up unasked, so it must not put private text on
a shared screen by default. The Show Labels setting turns the graph's titles off.

**The user's focus wins.** While there is a search, a selected memory, a path (or
one being picked) or an opened recall, a live recall is listed and does not
flash. Taking up one of those stops the part of a flash that has not started, and
the dim goes with it in a quarter of a second.

**"Just now" means just now.** A recall that arrived during a pause, or while an
overview was loading, is listed and never flashes afterwards.

**Ticker row.** `Recalled · 15 results · 6 in view · 41 ms`. The server sends at
most 25 ids, so a larger recall reads `100 results · 9 of the first 25 in view`. The
count follows the scene: it goes up when memories are loaded. A server that sends
no ids gives the row it always gave, and that row cannot be opened.

**The viewer's own searches** go through `/recall` too, so they come back on the
stream. They are labelled `Your search` and do not flash a second time.

**Opened recall.** Uses the search spotlight. A caption under the ticker reads
`Recall · 6 of 15 in view`, with `Load the other 9` and `Close`. It never shows the
query, revealed or not. Opening clears the search, the selection and the path.
Starting a search or a path closes it. Selecting a memory hands the scene over
and deselecting returns to the recall, as with search results. Escape with
nothing selected closes it, and so does clicking the row again. With none of its
memories in view the scene does not dim, as for a search that finds nothing in
the graph: there would be nothing to see.

**Loading** fetches each missing memory with `GET /graph/neighbors/{id}` (four at a
time) and adds that memory and its links to memories already loaded or loading
with it. The neighbours themselves are not added. That endpoint only reads.
`/recall` is not called again and `GET /memory/{id}` is not used, because both mark
a memory as accessed. Everything lands in one `append`, so the layout reheats
once. A memory that is gone (404) is counted as such and not offered again. One
that failed for another reason can be retried. The answer is dropped if the
recall was closed or the overview was replaced meanwhile.

**Every event plays like this.** A store, a link, an update and a delete dim the
scene and light their memories with their names, as a recall does, in the same
queue. A link sends one dot along itself, and its far end lights as the dot gets
there. The memory or link joins the graph at once whatever the queue looks like.
When the scene is not free, a recall is listed only and the others flash without
the dim. Links that enrichment adds after a store draw themselves in without
one: they have no ticker row, and the store has just had the scene.

**Hovering a row** shows everything its event says: the query and the results of a
recall, the text of a stored memory, both ends of a link. Nothing is fetched for
it, so a memory that is not loaded is counted and not named.

## How it is built

- `lib/ownRecalls.ts`: `fetchRecall` registers a search before it is sent, because
  the server emits the event before it answers. The event is matched on arrival,
  once, by the 50-character query preview, and by the ids when they are already
  known.
- `lib/streamEvents.ts`: a recall row carries `recall: { ids, total, own, elapsed }`.
  `nodeIds` stays empty, so the row is opened and never selects a single memory.
- `hooks/useLiveSpotlight.ts`: when an event may have the scene, given by `App`: the
  ids that may light, whether a search or a path has it, and what the user is
  looking into. `playLive` in `lib/choreography.ts` is the show itself.
- `lib/activity.ts`: the show is its own group, `LIVE_SPOTLIGHT_GROUP`, so it can
  be stopped without stopping a memory or a link coming in. Pause holds both. The
  dim is a `Backdrop` on the same bus, read once per frame. Putting the results in
  the search spotlight instead would re-render the canvas and recolour every link
  twice per recall.
- `hooks/useOpenRecall.ts` and `components/RecallCaption.tsx`: the opened recall.
- `GraphCanvas`: the spotlight no longer depends on there being a search term. It
  follows the set of matching ids, which is empty without a search or a recall.

## Calls made while building

1. Events play one after another, never on top of each other: two at once would
   not show which memories belong together. The next one's dim comes up before the
   last one's goes, so the scene does not pump. One that would have to wait more
   than 10 s does not get the scene.
2. "In the order returned", not "in rank order". A recall can be sorted by time and
   the event does not say so.
3. Loading has no Undo. It is an `append`, like a live arrival. `expand` would
   offer one, but it names a single centre memory. For the same reason it retires
   the Undo of the expansion before it.
4. A store or a link that happens during a dim comes into the graph right away and
   has its own turn after it.
5. An opened recall counts as the user's focus, so other recalls do not flash
   over it.

## Known limits

- The own-search match is by text. An agent that recalls with the same first 50
  characters in the same few seconds can be labelled `Your search` in its place.
  Another viewer tab's search shows as `Recalled`.
- `/graph/neighbors` returns at most 100 rows in no particular order. A loaded
  memory with more links than that can miss one to a memory in view.
- Results past the 25th are counted and cannot be shown or loaded.
- Loading was asked for, so it ignores the overview's type and minimum importance
  filters and the ceiling on live growth. The memories it adds count toward that
  ceiling. One click adds 25 at most.
