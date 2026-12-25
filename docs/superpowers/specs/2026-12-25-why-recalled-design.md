# Why recalled: score bars and a spotlight on the real results

Date: 2026-12-25. Step 4 of the build order in
`2026-12-25-live-pulse-design.md`. No backend change.

## Intent

A search returns up to 100 memories and the viewer shows them as a flat list.
`/recall` already says why each one is there: a score, the signals behind it and
the channel that found it. The viewer threw all of that away in
`mapRecallResultToNode`. This change keeps it and shows it, in the list, in the
inspector and on the graph.

Goals:

- Each result shows what its score is made of, in the server's own numbers.
- The scene lights the memories the search returned, not a second, different
  match set.
- Nothing on screen claims more than the response proves.

Non-goals: changing what `/recall` is asked for, explaining a recall made by an
agent (`memory.recall` stream events still carry no ids, automem#336), ranking
or re-scoring on the client.

Anti-goal: a chart that looks precise and is wrong. A bar built on assumed
weights is worse than no bar.

## What the server returns

Checked against `automem` `origin/develop` (202a959) and against a live store
(numbers only, no memory text).

- Beside `memory`, every result has `final_score`, `match_type`, `match_score`,
  `source` and `score_components`. Array order is the rank.
- `score_components` holds raw signals, before weighting. The score is
  `sum(weight x signal)` over vector, keyword, metadata, relation, tag, exact,
  importance, recency, confidence, relevance and temporal, plus `context` and
  `entity_expansion`, which are already in score units. `evidence`,
  `relevance_gated`, `original_text` and `inherited_*` are diagnostics and are
  never added.
- The weights are server settings and are not in the response.
- On the live store the code defaults reproduced 16 and 11 of 100 scores,
  because one weight there is not the default. With that weight corrected every
  score reproduces to 1e-15, the state replacements included.
- Scores are not capped at 1 (1.73 seen; a language or style word in the query
  adds up to 0.9 of `context`). `vector` can be negative.
- Some names mislead. `relevance` is the consolidation decay score and has
  nothing to do with the query. `confidence` is how sure the server is of the
  memory's type. A result with no text to match (`*`, or a tag-only search) is
  a "trending" row: the server puts its importance in the `keyword` slot.
- When the relevance gate fires (`relevance_gated`), importance, confidence,
  recency, tag and relevance were already scaled down before they were stored.
- The server adds up to three memories for a favoured tag through its
  "trending" query, so they arrive as `trending` rows with `context` points.
  `context_priority.language` is the server's name for the language it read
  into the search (`ts` gives typescript), not a word from the search.
- A `keyword` row from the graph word search scores text, tags and the whole
  phrase together. It is not a plain share of words.
- `keywords` are the words used for word and tag scoring only.
  `vector_search.enabled` only means a vector client exists; `matched: false`
  means it found nothing or failed. `score_filter.filtered_count` covers the
  score floor only.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| Rejected | Multiply by the default weights | Wrong on any server with its own weights, which includes the one this was built for. |
| Rejected | Show raw signals only | Honest, but importance 0.85 draws a longer bar than a 0.37 similarity that counts for three times as much. It does not answer "why". |
| Rejected | Ask the server for its weights | The right fix, and a backend change. Filed as a follow-up. |
| **Picked** | Prove the weights from the response | The score is exactly linear in the signals, so a response either confirms a set of weights or it does not. Costs one small solver. |

## The weights

`lib/recallExplain.ts`, pure, never throws (a malformed response explains
nothing).

"Reproduces" means every result that is not a state replacement has its
`final_score` matched within 1e-6. Replacements are judged one at a time
afterwards: their signals can describe the memory they replaced.

A response *determines* the weights when it has at least three more results
than signals in play and those signals are independent (columns scaled to unit
length, pivot floor 1e-8). A signal that is zero in every result is not in
play and keeps its default.

| The response | Weights used | Shown as |
|---|---|---|
| Determines the weights, and the remembered or default set reproduces | that set | proven |
| Determines the weights, and the solved set reproduces | solved | proven |
| Determines the weights, nothing reproduces | none | "do not add up", no breakdown |
| Does not determine them, the remembered or default set reproduces | that set | "fits", with a note that it is not proven |
| Does not determine them, nothing reproduces | none | "too few, or too alike", no breakdown |

A replacement can use signals that none of those results use. One such signal
is settled by its sum. With two or more the shares cannot be told apart, so
that row gets no breakdown.

Only proven weights are remembered, per server, for the session, and a response
proves only the weights it uses: the rest keep what an earlier search proved. That lets a
later three-result search be explained with weights that fit, and they are
re-checked against every response. A server's own weights are named in the
header only for signals this response exercised.

## What is drawn

**Result row.** Under the text: rank, a bar, the score, then the two largest
signals by name and the channel when it is not a plain meaning match. The bar's
full length is `max(1, best score here)`. It has at most three segments, one
per tone: what matched the search, what the memory brings regardless of the
search, and boosts. Tones, not hues (hue is memory type). With no weights the
bar is plain. A scored row drops the small importance bar, since two bars on
different scales get read against each other. A row the server did not return,
listed because its loaded text, tags or type match, says so. The tooltip lists
the parts and marks them rounded. It is not written as a sum, because numbers
rounded one by one need not add up.

**List header.** The three tones, then anything that changes how the list
should be read: meaning search off or empty, a context boost and the language
the server read into the search, weights that fit but are not proven, or no
breakdown and why (scores sent without their signals included).
The rest sits behind "How this list is scored": the bar's scale, the words
counted, results dropped for low scores, the server's own weights.

**Inspector.** "Why it was recalled", for a selected memory that is in the
result set on screen, headed by the search it answers. Two parts. *How it got
into the results*: the channel in words, with the caveat that applies (a
replacement's numbers are the older memory's when they were copied; a
similarity of zero on a word, tag or importance match means "not scored", not
"unlike"). A replacement is said to stand in for a memory the server "picked",
not one that "matched", since the older memory may have been added with no
words matched. A trending row that carries context points in a response with
injection is described as added for a favoured tag. *What its score is made
of*: one row per signal with its points, a
bar, and the signal times its weight. Signals that added nothing go in one
line. Negative points are listed and draw no bar. The relevance gate and
unproven weights each get a line.

Labels say what the number is: "Words found", "Similar meaning", "Whole
query", "Tag words", "Details match", "Importance", "Newness", "Type
confidence", "Staying power" (the decay score), "Linked", "Newest here",
"Context boost", "Shared entity". On a trending row the keyword slot reads
"Importance, again". So does a replacement's when the search had nothing to
match (`*`, or under three characters). A search like "the" counts no words but
still matches the whole phrase, and there the response does not say which of
the two a replacement carries: the slot reads "Phrase or importance" and the row
gets no breakdown.

**Scene.** Once the server has answered, the spotlight is its results that are
drawn: loaded, inside the timeline window, passing the tag filter, and narrowed
by the list's type pills using the type each row shows. A memory that only
contains the words is not lit. Loaded text matches stand in only while the
search is loading or after it fails. The dim holds while a search loads, so the
scene does not blink between terms, and when the type pills leave none of the
drawn results, so the scene does not light up as if everything matched. Search
effects belong to the results view:
with a memory selected, edges and the size pulse follow the selection, and
off-focus results keep a thin tint.

**Flash.** When a term's results arrive, the first 12 that are lit flash once
in rank order, 90 ms apart, all equally bright (brightness is not rank), through
the activity bus (group `recall`). No dots travel: nothing moved along a link.
Once per term, not on a refetch, a type pill or a loaded result. Skipped when a
memory is selected or motion is reduced, cancelled when the term changes, a
memory is selected, or a filter takes one of them out of the light (that one
goes dark at once, the others fade).

**Caption.** While results are on screen: "N of M results in the graph", plus
what applies: how many are hidden by filters (the max-importance filter
included), how many are of the chosen type, "click one to load it" at zero, and
"best K in view flash in rank order" while the flash plays. Its tooltip says
the order is the ranking, not a path.

**Stale answers.** The hook returns the term its data answers. `App` ignores
data for any other term, so an old result set never lights the scene, fills the
list or explains a memory for a search it does not belong to.

## Glow rule

One addition, written into `Legend.tsx`: a flash also marks the best results of
your own search as they arrive ("Active or found just now"). The spotlight is
the existing search highlight on a truer set. Rank and score never set a
resting brightness, a size or a hue.

## Checked

- Mock server with the real formula: default and custom weights, 100, 3 and 0
  scored results, a score that does not add up, a server with no score fields,
  meaning search off, dropped results, a style boost, trending, state
  replacements, a failed search, a slow search.
- Live store, one search, numbers only: weights proven, 100 of 100 scores
  reproduced, largest error 1.1e-16, under 1 ms.

## Not done

- Lighting results that are not loaded. They still need a click.
- Labels by rank. The ten label slots still go to the nearest matches.
- A breakdown when the weights cannot be found. Raw signals only.
- Telling a replacement of a tag-added memory apart from any other replacement.
  The response does not mark it.

## Follow-ups

- Backend: return the weights with the response, so nothing has to be solved.
- Backend: `_query` is left on each result in the response.
- Backend: nothing in the response says a placeholder vector was used.
- Viewer: the recall query cache key does not include the server.
