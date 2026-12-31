import type { GraphSnapshot, GraphNeighbors, GraphStats, GraphNode, GraphEdge } from '../lib/types'
import { currentRelationType } from '../lib/edgeStyles'
import { normalizeNode } from '../lib/normalizeNode'
import { resolveTypeColors } from '../lib/palette'
import { noteOwnRecall } from '../lib/ownRecalls'
import { normalizeServerUrl, resolveConnection, type ResolvedConnection } from '../lib/connection'

const SERVER_KEY = 'automem_server'
const TOKEN_KEY = 'automem_token'

/**
 * Detect if running in embedded mode (served from /viewer/ on same origin).
 * In embedded mode, we use relative URLs and get token from URL hash.
 */
export function isEmbeddedMode(): boolean {
  return window.location.pathname.startsWith('/viewer')
}

/**
 * The server and token every call below uses, resolved together from the URL
 * and saved config. The pairing rule lives in `lib/connection.ts`: nothing else
 * in this file reads `?server=`, `?token=`, `#token=` or the saved pair.
 */
function getConnection(): ResolvedConnection {
  return resolveConnection({
    search: window.location.search,
    hash: window.location.hash,
    embedded: isEmbeddedMode(),
    savedServer: localStorage.getItem(SERVER_KEY),
    savedToken: localStorage.getItem(TOKEN_KEY),
    pageOrigin: window.location.origin,
  })
}

function getApiBase(): string {
  return getConnection().base
}

function getToken(): string | null {
  return getConnection().token
}

function getAuthHeaders(): HeadersInit {
  const token = getToken()
  if (!token) {
    throw new Error('No API token configured')
  }
  return {
    'Content-Type': 'application/json',
    'X-API-Key': token,
  }
}

// A redirect could forward X-API-Key to a server the user never chose.
function fetchApi(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, redirect: 'error' })
}

/**
 * Verify the submitted pair before making it available to the rest of the app.
 * /health is public. /graph/types requires the key without reading any memories.
 */
export async function connectToServer(serverUrl: string, token: string): Promise<void> {
  const base = normalizeServerUrl(serverUrl)
  if (!base) throw new Error('Enter an AutoMem API URL starting with http:// or https://.')
  const entered = new URL(serverUrl.trim())
  if (entered.username || entered.password || entered.search || entered.hash) {
    throw new Error('Enter the AutoMem API URL without credentials, a query or a fragment.')
  }
  const key = token.trim()
  if (!key) throw new Error('Enter your AutoMem API token.')

  // Keep the timeout active through body parsing on browsers without AbortSignal.timeout.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetchApi(`${base}/graph/types`, {
      headers: { 'X-API-Key': key },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (response.status === 401 || response.status === 403) {
      throw new Error('Access denied. Check the API token for this server and try again.')
    }
    if (!response.ok) {
      throw new Error(`Could not verify access (HTTP ${response.status}). Check the AutoMem API URL.`)
    }
    // Some static hosts return the viewer HTML with status 200 for unknown paths.
    const data = await response.json().catch((err) => {
      if (err instanceof SyntaxError) return null
      throw err
    })
    if (!Array.isArray(data?.types)) {
      throw new Error('Expected an AutoMem API response. Check the server URL and port.')
    }
  } catch (err) {
    if (controller.signal.aborted) throw new DOMException('Connection timed out', 'TimeoutError')
    throw err
  } finally {
    clearTimeout(timer)
  }
  localStorage.setItem(SERVER_KEY, base)
  localStorage.setItem(TOKEN_KEY, key)
}

export function isAuthenticated(): boolean {
  return !!getToken()
}

/**
 * Classify an API error message as an auth rejection (bad/expired token).
 * Used to (a) skip pointless retries — a 401 won't fix itself — and (b) show
 * the "Access denied" card with a recovery path instead of the generic error.
 */
export function isAuthErrorMessage(message: string): boolean {
  return /\b(401|403)\b|unauthorized|forbidden|invalid\s+(api\s+)?(key|token)/i.test(message)
}

export interface ConnectionInfo {
  /** Resolved server origin the browser is actually talking to. */
  serverUrl: string
  /** The active token (whatever source won the priority chain), or null. */
  token: string | null
  /** Served from /viewer/ on the AutoMem API origin. */
  embedded: boolean
  /**
   * Token came from the URL (?token= or #token=) rather than localStorage —
   * i.e. a shared viewer link. Clearing stored credentials alone won't sign
   * such a session out; the URL has to be stripped too.
   */
  tokenFromUrl: boolean
  /**
   * What the link's `?server=` asked for, when that is not the server in use
   * (it came without a token, or is not a full http(s) URL). Null otherwise.
   */
  unusedLinkServer: string | null
}

/** What the session is connected to and how — for the Settings "Connection" section. */
export function getConnectionInfo(): ConnectionInfo {
  const connection = getConnection()
  return {
    serverUrl: connection.base || window.location.origin,
    token: connection.token,
    embedded: isEmbeddedMode(),
    tokenFromUrl: connection.tokenFromUrl,
    unusedLinkServer: connection.unusedLinkServer,
  }
}

/** A request the server answered with an error. `status` tells "gone" from "failed". */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text()
    let message = `API error: ${response.status}`
    try {
      const json = JSON.parse(text)
      message = json.description || json.error || message
    } catch {
      message = text || message
    }
    throw new ApiError(message, response.status)
  }
  return response.json()
}

export interface SnapshotParams {
  limit?: number
  minImportance?: number
  types?: string[]
  since?: string
}

/**
 * How many memories the overview loads unless someone picks another size. The
 * physics runs on the main thread, and this many settle in about five seconds.
 * More is a choice in Settings.
 */
export const DEFAULT_OVERVIEW_SIZE = 2000

/**
 * The most the server returns for one overview, so this is what "All" asks for.
 * Never ask with `limit=0`: servers before AutoMem PR #141 read it as "nothing".
 */
export const MAX_OVERVIEW_SIZE = 50000

const OVERVIEW_SIZE_KEY = 'automem_snapshot_cap'

function overviewSize(raw: string | null): number | null {
  // Floor before the check: 0.5 is above 0 and would still ask for 0.
  const n = raw == null ? NaN : Math.floor(Number(raw))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_OVERVIEW_SIZE) : null
}

/**
 * The overview size to start with: `?cap=` for this visit, else the one picked
 * last in this browser, else the default.
 */
export function initialOverviewSize(): number {
  try {
    return (
      overviewSize(new URLSearchParams(window.location.search).get('cap')) ??
      overviewSize(window.localStorage.getItem(OVERVIEW_SIZE_KEY)) ??
      DEFAULT_OVERVIEW_SIZE
    )
  } catch {
    return DEFAULT_OVERVIEW_SIZE
  }
}

export function saveOverviewSize(size: number): void {
  try {
    window.localStorage.setItem(OVERVIEW_SIZE_KEY, String(size))
  } catch {
    // Best effort: without storage the choice lasts until the next reload.
  }
}

function renameLegacyLinks(edges: GraphEdge[]): GraphEdge[] {
  return edges.map((e) => ({ ...e, type: currentRelationType(e.type) }))
}

export async function fetchGraphSnapshot(params: SnapshotParams = {}): Promise<GraphSnapshot> {
  const searchParams = new URLSearchParams()

  // Missing, 0 or NaN means the default size, never "nothing".
  const requested = params.limit && params.limit > 0 ? params.limit : DEFAULT_OVERVIEW_SIZE
  searchParams.set('limit', String(Math.min(requested, MAX_OVERVIEW_SIZE)))
  if (params.minImportance != null) searchParams.set('min_importance', String(params.minImportance))
  if (params.types?.length) searchParams.set('types', params.types.join(','))
  if (params.since) searchParams.set('since', params.since)

  const url = `${getApiBase()}/graph/snapshot?${searchParams}`
  const response = await fetchApi(url, { headers: getAuthHeaders() })
  const snapshot = await handleResponse<GraphSnapshot>(response)

  // Canonicalize colors at the chokepoint: everything downstream (the expand
  // reducer's normalizeNode, tag chips, settings swatches, cluster detection)
  // reads `meta.type_colors`, so resolving here makes every surface agree.
  // Nodes are recolored too so even the brief pre-reset render (App's raw
  // snapshot fallback) shows canonical hues.
  const type_colors = resolveTypeColors(snapshot.meta?.type_colors)
  return {
    ...snapshot,
    nodes: snapshot.nodes.map((n) => ({
      ...n,
      color: type_colors[n.type] ?? n.color,
    })),
    edges: renameLegacyLinks(snapshot.edges),
    meta: { ...snapshot.meta, type_colors },
  }
}

export interface NeighborsParams {
  depth?: number
  includeSemantic?: boolean
  semanticLimit?: number
}

export async function fetchGraphNeighbors(
  memoryId: string,
  params: NeighborsParams = {}
): Promise<GraphNeighbors> {
  const searchParams = new URLSearchParams()

  if (params.depth) searchParams.set('depth', String(params.depth))
  if (params.includeSemantic !== undefined) {
    searchParams.set('include_semantic', String(params.includeSemantic))
  }
  if (params.semanticLimit) searchParams.set('semantic_limit', String(params.semanticLimit))

  const url = `${getApiBase()}/graph/neighbors/${memoryId}?${searchParams}`
  const response = await fetchApi(url, { headers: getAuthHeaders() })
  const neighbors = await handleResponse<GraphNeighbors>(response)
  return { ...neighbors, edges: renameLegacyLinks(neighbors.edges) }
}

export async function fetchGraphStats(): Promise<GraphStats> {
  const response = await fetchApi(`${getApiBase()}/graph/stats`, { headers: getAuthHeaders() })
  const stats = await handleResponse<GraphStats>(response)
  const by_relationship: Record<string, number> = {}
  for (const [stored, count] of Object.entries(stats.by_relationship ?? {})) {
    const type = currentRelationType(stored)
    by_relationship[type] = (by_relationship[type] ?? 0) + count
  }
  return {
    ...stats,
    by_relationship,
    meta: { ...stats.meta, type_colors: resolveTypeColors(stats.meta?.type_colors) },
  }
}

/**
 * The backend hard-caps /recall at RECALL_MAX_LIMIT (100). Mirror it so we never
 * request more than the server returns; `count >= MAX_RECALL` means "capped —
 * there may be more; refine the query" (rendered as "100+").
 */
export const MAX_RECALL = 100

/**
 * One memory in a /recall response: id at top level, the record nested under
 * `memory`, and beside it the score it ranked by. Every score field is
 * optional: an older server sends none of them. `lib/recallExplain` is the
 * only reader of the score fields.
 */
export interface RecallResult {
  id: string
  /** What the list is ordered by. Not capped at 1. */
  final_score?: number
  /** The channel that found it: vector, keyword, metadata, state_replacement, trending, tag. */
  match_type?: string
  /** Present on a result the server scored itself; absent on a replacement whose score was copied. */
  original_score?: number
  /** The signals behind the score, before the server's weights. */
  score_components?: Record<string, unknown>
  memory?: {
    content?: string
    type?: string
    importance?: number
    confidence?: number
    tags?: string[]
    timestamp?: string
    updated_at?: string
    metadata?: Record<string, unknown>
    last_accessed?: string
    relevance_score?: number
    tag_prefixes?: string[]
  }
}

export interface RecallResponse {
  /** Number of results returned (== results.length, capped at the requested limit). */
  count: number
  results: RecallResult[]
  query?: string
  /** The words the server searched for, taken from the query. */
  keywords?: string[]
  vector_search?: { enabled?: boolean; matched?: boolean }
  /** Present when the server cut results that scored too far below the rest. */
  score_filter?: { filtered_count?: number }
  /** Present when the query named a language or style the server boosts for. */
  context_priority?: { language?: string | null; context?: string | null; injected?: boolean }
}

/**
 * Whole-store semantic search. Unlike the client-side filter over the loaded
 * snapshot, this reaches every memory in the store. Debounce the query upstream
 * (the SearchBar already debounces 300ms).
 */
export async function fetchRecall(query: string, limit: number = MAX_RECALL): Promise<RecallResponse> {
  const searchParams = new URLSearchParams()
  searchParams.set('query', query)
  searchParams.set('limit', String(Math.min(Math.max(1, limit), MAX_RECALL)))

  const url = `${getApiBase()}/recall?${searchParams}`
  const headers = getAuthHeaders()
  // The activity stream announces this search too, before it is answered.
  const settle = noteOwnRecall(query)
  let ids: string[] | undefined
  try {
    const response = await fetchApi(url, { headers })
    const recall = await handleResponse<RecallResponse>(response)
    ids = recall.results.map((r) => r.id)
    return recall
  } finally {
    settle(ids)
  }
}

/**
 * Map a /recall result into a GraphNode, run through the same `normalizeNode` the
 * expand reducer uses so list rows have a color and a later merge stays
 * consistent. A server that does not send the memory's real type sends
 * "Memory", and the node then shows the fallback colour until it is expanded
 * into the graph.
 */
export function mapRecallResultToNode(
  result: RecallResult,
  typeColors: Record<string, string> = {},
): GraphNode {
  const m = result.memory ?? {}
  // color/radius/opacity intentionally absent — normalizeNode fills them (and
  // coerces a non-finite importance/confidence, and a non-union type, to safe
  // defaults). The object satisfies `RawNode` (only `id` required), so no cast.
  return normalizeNode(
    {
      id: result.id,
      content: m.content ?? '',
      type: m.type ?? 'Memory',
      importance: m.importance,
      confidence: m.confidence,
      tags: m.tags ?? [],
      timestamp: m.timestamp ?? '',
      updated_at: m.updated_at,
      metadata: m.metadata,
    },
    typeColors,
  )
}

export async function updateMemory(
  memoryId: string,
  updates: { importance?: number; tags?: string[]; content?: string }
): Promise<void> {
  const response = await fetchApi(`${getApiBase()}/memory/${memoryId}`, {
    method: 'PATCH',
    headers: getAuthHeaders(),
    body: JSON.stringify(updates),
  })
  await handleResponse(response)
}

export async function deleteMemory(memoryId: string): Promise<void> {
  const response = await fetchApi(`${getApiBase()}/memory/${memoryId}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  })
  await handleResponse(response)
}

/**
 * Open the server's activity stream (`GET /stream`, Server-Sent Events).
 *
 * This is a plain `fetch`, not `EventSource`: EventSource cannot set request
 * headers, and the only other way to authenticate it is to put the token in
 * the URL (`?api_key=`), where it lands in server and proxy logs. Reading the
 * body as a stream keeps the token in the `X-API-Key` header like every other
 * call. Parsing and reconnection live in `./stream`.
 */
export function openActivityStream(signal: AbortSignal): Promise<Response> {
  const token = getToken()
  if (!token) {
    return Promise.reject(new Error('No API token configured'))
  }
  return fetchApi(`${getApiBase()}/stream`, {
    headers: { 'X-API-Key': token, Accept: 'text/event-stream' },
    cache: 'no-store',
    signal,
  })
}
