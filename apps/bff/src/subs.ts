const TIMESTAMP = /(\d{2}:\d{2}:\d{2}),(\d{3})/g

/** SRT is VTT with a header and dots; the player only accepts VTT. */
export function toVtt(input: string): string {
  const body = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(TIMESTAMP, '$1.$2')
  return `WEBVTT\n\n${body.trim()}\n`
}

export function subtitleType(name: string): string {
  return name.toLowerCase().endsWith('.vtt') ? 'text/vtt' : 'text/vtt'
}
