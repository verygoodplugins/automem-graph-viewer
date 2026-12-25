import { useState, FormEvent } from 'react'
import { KeyRound, ArrowRight, AlertCircle, Server } from 'lucide-react'
import { checkHealth, getConnectionInfo, setServerConfig } from '../api/client'
import { HOSTED_SERVER_URL, describeConnectError, getDefaultServerUrl } from '../lib/serverUrl'

interface TokenPromptProps {
  onSubmit: (token: string) => void
}

export function TokenPrompt({ onSubmit }: TokenPromptProps) {
  // linkServer: a server this page's link names but that is not in use
  // (lib/connection.ts). It is shown as text only. The field is never filled
  // from the link.
  // embedded: under /viewer/ the page connects to its own origin whatever is
  // saved, so the field shows that origin and is not editable.
  const [{ embedded, unusedLinkServer: linkServer }] = useState(getConnectionInfo)
  const [serverUrl, setServerUrl] = useState(() =>
    embedded ? window.location.origin : getDefaultServerUrl(!!linkServer)
  )
  const [startedWithoutServer] = useState(() => !serverUrl)
  const [token, setToken] = useState('')
  const [isValidating, setIsValidating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!token.trim() || !serverUrl.trim()) return

    setIsValidating(true)
    setError(null)

    try {
      // Test connection to the server
      await checkHealth(serverUrl)

      // Store config and notify parent
      setServerConfig(serverUrl, token)
      onSubmit(token)
    } catch (err) {
      setError(describeConnectError(err, serverUrl))
    } finally {
      setIsValidating(false)
    }
  }

  return (
    <div className="h-screen w-screen bg-void flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="flex flex-col items-center mb-8">
          <div className="w-16 h-16 rounded-2xl bg-surface-1 border border-hairline flex items-center justify-center mb-4 shadow-[0_0_24px_rgba(232,236,244,0.10)]">
            <span className="text-accent text-3xl leading-none">✦</span>
          </div>
          <h1 className="font-display text-2xl font-semibold text-ink tracking-tight">
            AutoMem Graph Viewer
          </h1>
          <p className="text-ink-3 mt-2 text-center">
            Explore your AI memory graph in 3D
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="glass rounded-xl p-6 space-y-4">
          {/* Server URL */}
          <div>
            <label className="block mb-2 text-sm font-medium text-ink-2">
              Server URL
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Server className="w-5 h-5 text-ink-3" />
              </div>
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder={linkServer ? 'https://' : HOSTED_SERVER_URL}
                className={`w-full pl-10 pr-4 py-3 bg-black/30 border border-white/10 rounded-lg focus:border-accent focus:ring-1 focus:ring-accent outline-none transition-colors placeholder-ink-3 ${
                  embedded ? 'text-ink-3' : 'text-ink'
                }`}
                readOnly={embedded}
                autoFocus={startedWithoutServer}
              />
            </div>
            <p className="mt-1 text-xs text-ink-4">
              {embedded
                ? 'This page connects to the server it is served from'
                : 'Your AutoMem server endpoint'}
            </p>
            {linkServer && (
              <p className="mt-2 text-xs text-ink-3 break-words">
                This link names{' '}
                <span className="font-mono text-ink-2 break-all select-all">{linkServer}</span>.{' '}
                {embedded
                  ? 'This page only connects to its own server, so that one was not used.'
                  : 'To connect to it, enter its full http(s) URL here with its token.'}
              </p>
            )}
          </div>

          {/* API Token */}
          <div>
            <label className="block mb-2 text-sm font-medium text-ink-2">
              API Token
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <KeyRound className="w-5 h-5 text-ink-3" />
              </div>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Enter your AutoMem API token"
                className="w-full pl-10 pr-4 py-3 bg-black/30 border border-white/10 rounded-lg focus:border-accent focus:ring-1 focus:ring-accent outline-none transition-colors text-ink placeholder-ink-3"
                autoFocus={!startedWithoutServer}
              />
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-danger text-sm p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!token.trim() || !serverUrl.trim() || isValidating}
            className="w-full flex items-center justify-center gap-2 py-3 bg-accent text-void hover:bg-white disabled:opacity-50 disabled:cursor-not-allowed rounded-lg font-medium transition-all"
          >
            {isValidating ? (
              <>
                <div className="w-5 h-5 border-2 border-black/20 border-t-black/80 rounded-full animate-spin" />
                Connecting...
              </>
            ) : (
              <>
                Connect
                <ArrowRight className="w-5 h-5" />
              </>
            )}
          </button>

          <p className="text-xs text-ink-4 text-center">
            Your credentials are stored locally and never sent to third parties.
          </p>
        </form>

        {/* Help text */}
        <p className="mt-6 text-sm text-ink-4 text-center">
          Don&apos;t have an AutoMem server?{' '}
          <a
            href="https://github.com/verygoodplugins/automem"
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent hover:text-ink"
          >
            Deploy one now
          </a>
        </p>
      </div>
    </div>
  )
}
