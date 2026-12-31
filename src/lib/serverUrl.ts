/** Hosted AutoMem API the connect form points at outside local installs. */
const HOSTED_SERVER_URL = 'https://automem.up.railway.app'

const SERVER_KEY = 'automem_server'

/**
 * True for hosts that only ever resolve to this machine. `URL.hostname` keeps
 * the brackets on IPv6 literals, so `[::1]` is the form browsers report.
 */
export function isLocalDevHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.localhost')
  )
}

/**
 * True when the page's own origin answers the API routes: the Vite dev server,
 * which proxies them to VITE_API_TARGET, reached on a local development host.
 *
 * The hostname alone is not enough. A production build served locally by
 * `npm run start` has no proxy, and server.mjs answers /health with the SPA
 * shell, so the page origin is not a usable server there.
 */
export function hasLocalDevProxy(): boolean {
  return import.meta.env.DEV && isLocalDevHost(window.location.hostname)
}

/**
 * Initial value for the connect form's Server URL field outside embedded mode
 * (embedded, the form shows the page's own origin and never calls this).
 *
 * A server the user already saved wins. When the page's link names a server
 * that is not in use, the field starts empty: neither default is the server the
 * link asked for, and where the token goes is the user's call (the form shows
 * the link's server as text, never as the value). Otherwise, under the local
 * dev server the page's own origin is the working answer: the proxy forwards
 * the API routes, while the hosted URL is a cross-origin request the API's CORS
 * policy rejects. A local production build connects to the API directly.
 */
export function getDefaultServerUrl(linkNamesAnotherServer = false): string {
  const saved = localStorage.getItem(SERVER_KEY)
  if (saved) return saved
  if (linkNamesAnotherServer) return ''
  if (hasLocalDevProxy()) return window.location.origin
  return isLocalDevHost(window.location.hostname) ? 'http://localhost:8001' : HOSTED_SERVER_URL
}

/**
 * Turn a failed connection check into text worth showing in the connect form.
 *
 * `fetch` rejects with a TypeError when no response ever arrived (CORS block,
 * DNS failure, refused connection), and the browser's message for all of them
 * is a bare "Failed to fetch". HTTP statuses arrive as a plain Error that
 * already says what went wrong, so those pass through untouched.
 */
export function describeConnectError(err: unknown, serverUrl: string): string {
  if (err instanceof Error && err.name === 'TimeoutError') {
    return 'The server took too long to respond. Check the API URL and try again.'
  }
  const message = (err instanceof Error && err.message) || 'Connection failed'
  if (!(err instanceof TypeError)) return message

  let target: URL
  try {
    target = new URL(serverUrl.trim())
  } catch {
    return message
  }
  if (target.origin === window.location.origin) {
    return 'Could not reach the API. Check the server and use its final URL without redirects.'
  }

  const blocked = `Could not reach ${target.origin} from this page. Check the API URL, redirects and allowed origins (CORS).`
  if (!hasLocalDevProxy()) return blocked
  return `${blocked} Enter ${window.location.origin} as the Server URL to use the dev proxy, which forwards to VITE_API_TARGET.`
}
