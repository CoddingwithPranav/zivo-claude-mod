// The finder's borders, drawn in characters so that a title can sit in them.
export const BORDER = '#6e7681'
export const TITLE = '#4daafc'

/** The two runs of a border line on either side of its label. */
export const around = (label: string, width: number): readonly [left: string, right: string] => {
  const free = Math.max(0, width - 2 - [...label].length)
  const left = Math.floor(free / 2)
  return ['─'.repeat(left), '─'.repeat(free - left)]
}
