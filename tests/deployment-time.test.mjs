import assert from 'node:assert/strict'
import {getGridexDeploymentMetadata} from '../lib/ops/config.ts'
process.env.VERCEL_GIT_COMMIT_SHA = 'abcdef'
delete process.env.GRIDEX_BUILD_TIMESTAMP
assert.equal(getGridexDeploymentMetadata().buildTimestamp,null)
process.env.GRIDEX_BUILD_TIMESTAMP = '2026-12-30T12:05:00.000Z'
assert.equal(getGridexDeploymentMetadata().buildTimestamp,process.env.GRIDEX_BUILD_TIMESTAMP)
