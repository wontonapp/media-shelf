const TIMESTAMP = /(\d{2}:\d{2}:\d{2}),(\d{3})/g

/** SRT is VTT with a header and dots; the player only accepts VTT. */
export function toVtt(input: string): string {
  const body = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const text = body.replace(TIMESTAMP, '$1.$2').trimEnd()
  if (text.startsWith('WEBVTT')) return `${text}\n`
  return `WEBVTT\n\n${text}\n`
}

export function subtitleType(name: string): string {
  return name.toLowerCase().endsWith('.vtt') ? 'text/vtt' : 'text/vtt'
}
