const MAX_TITLE = 48

/**
 * A short name for a memory. Memories have no title of their own, but most open
 * with one ("Brief title. Then the context."): the first sentence if it is short
 * enough, else the first words.
 */
export function memoryTitle(content: string): string {
  const line = (content.trim().split('\n', 1)[0] ?? '').replace(/^#+\s*|\*\*|`/g, '').trim()
  const sentence = /^.{8,}?[.:!?](?=\s|$)/.exec(line)?.[0].slice(0, -1)
  const text = sentence && sentence.length <= MAX_TITLE ? sentence : line
  if (text.length <= MAX_TITLE) return text
  const cut = text.slice(0, MAX_TITLE)
  const space = cut.lastIndexOf(' ')
  return `${(space > MAX_TITLE / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}
