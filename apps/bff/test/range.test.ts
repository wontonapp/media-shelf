import { describe, expect, it } from 'vitest'

import { parseRange } from '@media-shelf/adapter-core'

describe('parseRange', () => {
  it('rejects every range on an empty file', () => {
    expect(parseRange('bytes=-10', 0)).toBeNull()
    expect(parseRange('bytes=0-', 0)).toBeNull()
  })
})
