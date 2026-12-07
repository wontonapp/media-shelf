import { runAdapterContract, runWriteContract } from '@media-shelf/adapter-core/contract'

import { localCase } from './local-case.js'

runAdapterContract('local-fs', localCase)
runWriteContract('local-fs', localCase)
