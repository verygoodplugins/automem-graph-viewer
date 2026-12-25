import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  fetchGraphSnapshot,
  fetchGraphNeighbors,
  fetchGraphStats,
  fetchRecall,
  getConnectionInfo,
  mapRecallResultToNode,
  MAX_RECALL,
  type RecallResponse,
  type SnapshotParams,
  type NeighborsParams,
} from '../api/client'
import { explainRecall, type RecallExplain, type ScoreWeights } from '../lib/recallExplain'
import type { GraphNode } from '../lib/types'

export function useGraphSnapshot(params: SnapshotParams & { enabled?: boolean } = {}) {
  const { enabled = true, ...queryParams } = params

  return useQuery({
    queryKey: ['graph', 'snapshot', queryParams],
    queryFn: () => fetchGraphSnapshot(queryParams),
    enabled,
  })
}

export function useGraphNeighbors(memoryId: string | null, params: NeighborsParams = {}) {
  return useQuery({
    queryKey: ['graph', 'neighbors', memoryId, params],
    queryFn: () => fetchGraphNeighbors(memoryId!, params),
    enabled: !!memoryId,
  })
}

export function useGraphStats(enabled = true) {
  return useQuery({
    queryKey: ['graph', 'stats'],
    queryFn: fetchGraphStats,
    enabled,
  })
}

export interface RecallData {
  /** The term these results answer. A caller checks it against the term on screen. */
  term: string
  /** Search results across the whole store, mapped to GraphNodes (relevance order). */
  results: GraphNode[]
  /** Number returned (== results.length). */
  count: number
  /** True when the result set hit the server cap — there may be more; refine. */
  capped: boolean
  /** Why each result is there: its score, and what the score is made of. */
  explain: RecallExplain
}

/** What the recall query caches: the response, the term asked and the server asked. */
interface RecallFetch {
  term: string
  server: string
  response: RecallResponse
}

/**
 * The weights each server last proved it scores with. A short result list
 * cannot prove them on its own, so the last proven set is offered as a hint
 * for the same server. `explainRecall` still checks it against every score.
 */
const provenWeights = new Map<string, ScoreWeights>()

/**
 * Whole-store search via /recall. Keyed only on the (debounced) term, so the
 * result set is cached per query. `typeColors` is applied in `select` (cheap,
 * cosmetic) rather than the key, so changing the palette recolors cached results
 * without a refetch. Disabled until the term is non-empty.
 */
export function useRecall(term: string, typeColors?: Record<string, string>) {
  const trimmed = term.trim()
  // Stable, so the explanation is worked out once per response and not on
  // every render of the caller. Everything it returns is a plain object or
  // array: the query keeps the identity of unchanged plain data, and callers
  // depend on that.
  const select = useCallback(
    ({ term: asked, server, response }: RecallFetch): RecallData => {
      const explain = explainRecall(response, provenWeights.get(server) ?? null)
      if (explain.weights && explain.weightsProven) provenWeights.set(server, explain.weights)
      return {
        term: asked,
        results: response.results.map((r) => mapRecallResultToNode(r, typeColors ?? {})),
        count: response.count,
        capped: response.results.length >= MAX_RECALL,
        explain,
      }
    },
    [typeColors],
  )
  return useQuery({
    queryKey: ['recall', trimmed],
    queryFn: async (): Promise<RecallFetch> => ({
      term: trimmed,
      server: getConnectionInfo().serverUrl,
      response: await fetchRecall(trimmed, MAX_RECALL),
    }),
    enabled: !!trimmed,
    select,
  })
}
