import { DYNAMIC_PRICE_ERROR } from '../lib/website/dynamicPriceConsent.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import {
  rememberPendingCheckoutAttempt, readPendingCheckoutAttempt,
  subscribeToPendingCheckoutAttempt, clearPendingCheckoutAttempt, settleCheckoutAttempt,
} from '../lib/website/pendingCheckoutAttempt.ts'

test('PROD-73 retains the pending attempt across reload until its own receipt arrives', (t) => {
  const values = new Map()
  const storage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  const tab = () => Object.assign(new EventTarget(), { sessionStorage: storage })
  globalThis.window = tab()
  t.after(() => { delete globalThis.window })
  const id = '11111111-1111-4111-8111-111111111111'
  rememberPendingCheckoutAttempt(id)
  globalThis.window = tab()
  const events = []
  const unsubscribe = subscribeToPendingCheckoutAttempt(() => events.push(readPendingCheckoutAttempt()))
  clearPendingCheckoutAttempt('22222222-2222-4222-8222-222222222222')
  rememberPendingCheckoutAttempt('not-an-attempt')
  assert.deepEqual([...values.values()], [id])
  assert.equal(readPendingCheckoutAttempt(), id)
  clearPendingCheckoutAttempt(id)
  assert.deepEqual(events, [null])
  unsubscribe()
  assert.equal(values.size, 0)
})

test('PROD-73 only a confirmed terminal rejection releases an uncertain attempt for a new ID', async t => {
  const values = new Map()
  globalThis.window = Object.assign(new EventTarget(), { sessionStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  } })
  t.after(() => { delete globalThis.window })
  const first = '11111111-1111-4111-8111-111111111111'
  const second = '22222222-2222-4222-8222-222222222222'
  // Run the actual server action's OPS failure branch with synthetic responses.
  const path = new URL('../app/(public)/teckna-avtal/page.tsx', import.meta.url)
  const source = ts.createSourceFile('page.tsx', readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const findFunction = (block, name) => block.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name)
  const action = findFunction(findFunction(source, 'TecknaPage').body, 'submitApplicationAction')
  const failure = action.body.statements.find(item => ts.isTryStatement(item) &&
    item.tryBlock.getText(source).includes('await submitApplicationToOps()')).catchClause
  const helpers = ['asRecord', 'stringFromRecord', 'opsErrorContext', 'opsErrorCode', 'opsFieldFailure']
    .map(name => findFunction(source, name).getText(source)).join('\n')
  const script = ts.transpileModule(helpers + '\nasync function reject(error, submissionLock = "pending") ' + failure.block.getText(source), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const reject = runInNewContext(script + '\nreject', {
    DYNAMIC_PRICE_ERROR, isOpsError: () => true, updateWebsiteSubmission: async () => {}, submissionAttemptId: first,
    fail: (code, options) => ({ code, ...options }), console: { error() {} },
  })
  for (const details of [{ code: "dynamic_price_consent_required" }, { error: { code: "dynamic_price_consent_required" } }]) {
    const result = await reject({ status: 422, details }, "started")
    assert.equal(result.step, 1)
    assert.equal(result.rotateSubmissionAttempt, true)
    assert.match(result.fieldErrors.legal, /riskerna.*kryssa i.*dynamiskt elpris/)
    assert.equal((await reject({ status: 422, details })).keepPendingAttempt, true)
  }
  const stale = { status: 422, details: { error: { code: 'order_confirmation_invalid' } } }
  const retry = await reject(stale, 'started')
  assert.equal(retry.step, 1)
  assert.equal(retry.code, 'order_confirmation_invalid')
  assert.equal(retry.rotateSubmissionAttempt, true)
  assert.equal((await reject(stale)).keepPendingAttempt, true)
  const failed = await reject({ status: 409, details: { error: { code: 'idempotent_failed' } } })
  assert.equal(failed.rotateSubmissionAttempt, true)
  assert.equal(failed.confirmedTerminalFailure, true)
  function submit(id, result) {
    const previous = readPendingCheckoutAttempt()
    if (previous && previous !== id) return false
    rememberPendingCheckoutAttempt(id)
    settleCheckoutAttempt(id, previous, result)
    return true
  }
  assert.ok(submit(first, await reject({ status: 503 })))
  for (const result of [
    await reject({ status: 409, details: { code: 'idempotency_in_progress' } }),
    await reject({ status: 409, details: { code: 'idempotency_key_payload_mismatch' } }),
    await reject({ status: 422 }),
  ]) {
    assert.ok(submit(first, result))
    assert.equal(readPendingCheckoutAttempt(), first)
    assert.equal(submit(second, {}), false)
  }
  assert.ok(submit(first, failed))
  assert.equal(readPendingCheckoutAttempt(), null)
  assert.ok(submit(second, { keepPendingAttempt: true }))
  settleCheckoutAttempt(first, first, { confirmedTerminalFailure: true })
  assert.equal(readPendingCheckoutAttempt(), second, 'a late rejection for the first attempt cannot clear the next')
  clearPendingCheckoutAttempt(second)
  assert.ok(submit(second, { step: 1 }))
  assert.equal(readPendingCheckoutAttempt(), null, 'initial validation rejection releases the draft')
})
