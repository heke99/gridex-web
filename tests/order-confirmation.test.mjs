import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { reviewForBundle, readOrderConfirmation } from '../lib/website/orderConfirmation.ts'

const payment_obligation = { version: 'payment_obligation_v1', text: 'Jag blir betalningsskyldig.', button: 'Beställ el med betalningsskyldighet' }
const payment = { version: payment_obligation.version, accepted: true }
const receipt = {
  sha256: 'a'.repeat(64), sequence_number: '3', created_at: '2026-12-30', valid_from: '2026-12-31',
  terms_text: 'Villkor för inmatning.', examples: 'Räkneexempel.', optional_payment: 'Jag väljer frivillig betalning.',
  price_model: { kind: 'quarter_hour', negativePrice: 'pay_negative_spot_only', adjustmentOrePerKwh: '-2', monthlyFeeSekExVat: '0' },
}
const bundle = order_terms => ({ complete: true, offer_reference: 'test', raw: order_terms ? { order_terms } : {} })
const read = (terms, data) => readOrderConfirmation('private', 'consumption', 'test', data, async () => bundle(terms))
const terms = { payment_obligation, production_receipt_terms: receipt }
function click(terms) {
  const data = new FormData()
  data.set('payment_obligation', reviewForBundle(bundle(terms)).buttonValue)
  return data
}
test('äldre Ops, företag och produktion skickar inget nytt fält', async () => {
  assert.deepEqual(await read(undefined, new FormData()), {})
  for (const [type, direction] of [['business','consumption'], ['private','production']]) {
    assert.deepEqual(await readOrderConfirmation(type, direction, 'test', click(terms), assert.fail), {})
  }
})
test('just den visade knappen krävs, även utan inmatning', async () => {
  const plain = { payment_obligation }
  assert.equal(await read(plain, new FormData()), null)
  assert.deepEqual(await read(plain, click(plain)), { order_confirmation: { payment_obligation: payment } })
  assert.equal(await read({ payment_obligation: { ...payment_obligation, button: 'Ändrad' } }, click(plain)), null)
  assert.equal(await read(undefined, click(plain)), null)
  assert.throws(() => reviewForBundle(bundle({})))
})
for (const accepted of [true, false]) test('separat frivilligt val ' + accepted, async () => {
  const form = click(terms)
  if (accepted) form.set('optional_payment', receipt.sha256)
  assert.deepEqual(await read(terms, form), { order_confirmation: {
    payment_obligation: payment, production_receipt_terms: { sha256: receipt.sha256, accepted },
  } })
  assert.equal(await read({ ...terms, production_receipt_terms: { ...receipt, sha256: 'b'.repeat(64) } }, form), null)
  form.append('optional_payment', 'old')
  assert.equal(await read(terms, form), null)
})
test('ingen frivillig betalning utan erbjudande', async () => {
  const fixed = structuredClone(terms)
  delete fixed.production_receipt_terms.optional_payment
  fixed.production_receipt_terms.price_model.negativePrice = 'floor_zero'
  const form = click(fixed)
  assert.equal((await read(fixed, form)).order_confirmation.production_receipt_terms.accepted, false)
  form.set('optional_payment', receipt.sha256)
  assert.equal(await read(fixed, form), null)
})
test('villkor, avdrag, exempel och tom ruta före rätt betalningsknapp', () => {
  const code = ts.transpileModule(readFileSync('components/signup/OrderSubmit.tsx', 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  runInNewContext(code, { exports, React, require: () => ({ useFormStatus: () => ({ pending: false }) }) })
  const render = review => renderToStaticMarkup(React.createElement(exports.OrderButton, { review }))
  const html = render(reviewForBundle(bundle(terms)))
  for (const text of [receipt.terms_text, 'Avdrag 2 öre/kWh', receipt.examples, receipt.optional_payment, payment_obligation.text]) {
    assert.ok(html.slice(0,html.indexOf('<button')).includes(text))
  }
  assert.match(html, /name="optional_payment"/)
  assert.doesNotMatch(html, /checked=|required=/)
  assert.ok(html.includes('>' + payment_obligation.button + '</button>'))
  assert.match(html, /<button[^>]+name="payment_obligation"/)
  assert.doesNotMatch(render(null), /payment_obligation|optional_payment/)
})
