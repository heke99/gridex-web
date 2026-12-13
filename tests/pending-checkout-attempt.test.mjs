import assert from 'node:assert/strict'
import test from 'node:test'
import {
  rememberPendingCheckoutAttempt, readPendingCheckoutAttempt,
  subscribeToPendingCheckoutAttempt, clearPendingCheckoutAttempt,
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
