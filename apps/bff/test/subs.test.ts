import { describe, expect, it } from 'vitest'

import { toVtt } from '../src/subs'

describe('toVtt', () => {
  it('converts srt timestamps and adds the header', () => {
    const vtt = toVtt('1\n00:00:00,500 --> 00:00:01,500\n嗨\n')
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true)
    expect(vtt).toContain('00:00:00.500 --> 00:00:01.500')
  })

  it('leaves an existing vtt header alone', () => {
    const source = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n你好\n'
    expect(toVtt(source)).toBe(source)
  })

  it('normalises BOM and CRLF without repeating the header', () => {
    const vtt = toVtt('\uFEFFWEBVTT\r\n\r\n00:00:01.000 --> 00:00:02.000\r\n你好\r\n')
    expect(vtt.match(/WEBVTT/g)).toHaveLength(1)
    expect(vtt).not.toContain('\r')
  })
})
