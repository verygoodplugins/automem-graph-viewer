/**
 * Which AutoMem server the viewer talks to, and with which token.
 *
 * The two are decided together, as a pair, so a token only ever travels to the
 * server it was given for:
 *
 * - A link can name a server with `?server=`. That server is used only when
 *   the same link also carries its own token (`?token=` or `#token=`), and then
 *   with that token and no other.
 * - A link that names a server it cannot be paired with (no token, or a value
 *   that is not an absolute http(s) URL, a blank one included) brings nothing.
 *   Its token, if it has one, was meant for that server, so it is not sent
 *   anywhere else.
 * - A token saved in this browser goes to the server it was saved with (or to
 *   the page's own origin). A `?server=` never redirects it.
 * - A link with a token and no `?server=` means "this token, on the server
 *   already in use": the saved one, or the page's own origin.
 *
 * Everything here is a pure function of its input, so the rule can be read and
 * checked in one place. `src/api/client.ts` feeds it the live URL and storage.
 */

export interface ConnectionInput {
  /** `window.location.search` */
  search: string
  /** `window.location.hash` */
  hash: string
  /** Served from `/viewer/` on the AutoMem API origin. */
  embedded: boolean
  /** `localStorage.automem_server` */
  savedServer: string | null
  /** `localStorage.automem_token` */
  savedToken: string | null
  /** `window.location.origin`: where an empty base sends requests. */
  pageOrigin: string
}

export interface ResolvedConnection {
  /** Prefix for every API call. Empty means the page's own origin. */
  base: string
  /** The token that belongs to `base`, or null when there is none. */
  token: string | null
  /** The token came from the URL rather than from storage. */
  tokenFromUrl: boolean
  /**
   * What the link's `?server=` asked for when that is not the server in use:
   * it came without a token, or it is not an absolute http(s) URL. For display
   * only. Null when the link named no server, or the one in use.
   */
  unusedLinkServer: string | null
}

/** Longest `?server=` value echoed back for display. */
const MAX_DISPLAYED_SERVER = 200

/**
 * Reduce a server URL to what requests are built from: scheme, host, port and
 * an optional path prefix. Returns null for anything that is not an absolute
 * http(s) URL, so a relative path or another scheme never becomes a base.
 *
 * The value has to spell out `http://` or `https://` and a host. The URL parser
 * alone would also accept `https:host` and `https:/host` and read a host into
 * them, which is not what was written.
 */
export function normalizeServerUrl(value: string | null | undefined): string | null {
  const raw = value?.trim()
  if (!raw || !/^https?:\/\/[^/\\?#]/i.test(raw)) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  // `origin` drops any user:password@ part; the query and hash are dropped too.
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

/**
 * A `?server=` value that cannot be used, cut down to something safe to show:
 * no query or hash (a hand-built link can nest a token there), no
 * `user:password@` part, and a bounded length.
 */
function displayText(raw: string): string {
  const text = raw.split(/[?#]/)[0]
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(text)?.[0] ?? ''
  const rest = text.slice(scheme.length)
  const cut = rest.search(/[/\\]/)
  const authority = cut === -1 ? rest : rest.slice(0, cut)
  const tail = cut === -1 ? '' : rest.slice(cut)
  const host = authority.slice(authority.lastIndexOf('@') + 1)
  return `${scheme}${host}${tail}`.slice(0, MAX_DISPLAYED_SERVER)
}

/**
 * `token`, or its alias `api_token`. Viewer links are routinely hand-built and
 * `api_token` is a natural guess. Reading only `token` silently drops the
 * credential and surfaces as a bogus 401 ("right key, still unauthorized").
 */
function readToken(params: URLSearchParams): string | null {
  return params.get('token') || params.get('api_token')
}

export function resolveConnection(input: ConnectionInput): ResolvedConnection {
  const query = new URLSearchParams(input.search)
  const hashParams = new URLSearchParams(input.hash.replace(/^#/, ''))
  const urlToken = readToken(query) || readToken(hashParams)
  // What the link asked for, as written, and the usable form of it (if any).
  const askedServer = query.get('server')?.trim() || null
  const linkServer = normalizeServerUrl(askedServer)

  // A link that brings both halves is used as-is. The saved token is not read.
  if (linkServer && urlToken) {
    return { base: linkServer, token: urlToken, tokenFromUrl: true, unusedLinkServer: null }
  }

  // Otherwise the server is the saved one (the page's own origin when embedded
  // or when nothing is saved), whatever the link asked for.
  const base = input.embedded ? '' : input.savedServer || ''
  const inUse = normalizeServerUrl(base || input.pageOrigin)

  // A token that arrived next to a `?server=` belongs to that server. When the
  // server cannot be used, the token is dropped with it. Presence decides, so a
  // blank `?server=` drops the token too.
  const linkToken = query.has('server') ? null : urlToken

  return {
    base,
    token: linkToken || input.savedToken,
    tokenFromUrl: !!linkToken,
    unusedLinkServer:
      askedServer && (!linkServer || linkServer !== inUse)
        ? linkServer
          ? linkServer.slice(0, MAX_DISPLAYED_SERVER)
          : displayText(askedServer) || null
        : null,
  }
}
