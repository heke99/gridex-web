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
function loadButton() {
  const code = ts.transpileModule(readFileSync('components/signup/OrderSubmit.tsx', 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  runInNewContext(code, { exports, React, require: () => ({ useFormStatus: () => ({ pending: false }) }) })
  return exports.OrderButton
}
const OrderButton = loadButton()
const emptyChoice = { acceptedFor: null, locked: false, onChange: assert.fail }
const render = (review, choice = emptyChoice) => renderToStaticMarkup(React.createElement(OrderButton, { review, choice }))

test('villkor, avdrag, exempel och tom ruta före rätt betalningsknapp', () => {
  const html = render(reviewForBundle(bundle(terms)))
  for (const text of [receipt.terms_text, 'Avdrag 2 öre/kWh exklusive moms', receipt.examples, receipt.optional_payment, payment_obligation.text]) {
    assert.ok(html.slice(0,html.indexOf('<button')).includes(text))
  }
  assert.match(html, /name="optional_payment"/)
  assert.doesNotMatch(html, /checked=|required=/)
  assert.ok(html.includes('>' + payment_obligation.button + '</button>'))
  assert.match(html, /<button[^>]+name="payment_obligation"/)
  assert.doesNotMatch(render(null), /payment_obligation|optional_payment/)
})

test('visar fast inmatningspris och månadsavgift exakt före beställningen', () => {
  const fixed = structuredClone(terms)
  delete fixed.production_receipt_terms.optional_payment
  const model = fixed.production_receipt_terms.price_model = {
    kind: 'fixed', negativePrice: 'floor_zero', fixedOrePerKwh: '12.345678', adjustmentOrePerKwh: '0',
    monthlyFeeSekExVat: '20.50', monthlyFeePartialMonth: 'per_day',
  }
  const html = render(reviewForBundle(bundle(fixed))).split('<button')[0]
  assert.match(html, /Fast inmatningspris 12,345678 öre\/kWh exklusive moms/)
  assert.match(html, /Månadsavgift 20,50 kr per månad exklusive moms/)
  assert.match(html, /beräknas avgiften per dag/)
  assert.doesNotMatch(html, /Tillägg|Avdrag|optional_payment/)
  model.monthlyFeePartialMonth = 'full'
  model.fixedOrePerKwh = '0'
  const zero = render(reviewForBundle(bundle(fixed)))
  assert.match(zero, /Fast inmatningspris 0 öre\/kWh/)
  assert.match(zero, /Hela avgiften gäller/)
  model.adjustmentOrePerKwh = '1.25'
  assert.match(render(reviewForBundle(bundle(fixed))), /Tillägg 1,25 öre\/kWh exklusive moms/)
  const spot = render(reviewForBundle(bundle(terms)))
  assert.doesNotMatch(spot, /Fast inmatningspris/)
  assert.match(spot, /Månadsavgift 0 kr per månad exklusive moms/)
  for (const key of ['fixedOrePerKwh', 'monthlyFeeSekExVat']) {
    for (const missing of [undefined, '', '-1', 'inte ett pris']) {
      const bad = structuredClone(fixed)
      bad.production_receipt_terms.price_model[key] = missing
      assert.throws(() => reviewForBundle(bundle(bad)))
    }
  }
})

test('ändrat frivilligt val byter försök direkt efter avslag, aldrig under en oklar leverans', () => {
  const path = 'components/signup/CustomerApplicationForm.tsx'
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const form = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name.text === 'CustomerApplicationForm')
  const get = name => form.body.statements.find(node => ts.isFunctionDeclaration(node) && node.name.text === name).getText(source)
  let attempt = 1, saved = null, pending = null
  const submissionState = { keepPendingAttempt: false }
  const change = runInNewContext(ts.transpileModule(get('rotateSubmissionAttempt') + '\n' + get('changeOptionalPayment'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText + '\nchangeOptionalPayment', {
    crypto: { randomUUID: () => attempt + 1 }, setSubmissionAttemptId: next => { attempt = next },
    readPendingCheckoutAttempt: () => pending, submissionState, orderScope: 'offert',
    setOptionalPayment: value => { saved = value },
  })
  const review = reviewForBundle(bundle(terms))
  function inputs(node) {
    if (!React.isValidElement(node)) return []
    return node.type === 'input' ? [node.props] : React.Children.toArray(node.props.children).flatMap(inputs)
  }
  const fields = (current = review) => inputs(OrderButton({ review: current, choice: {
    acceptedFor: saved?.buttonValue ?? null, locked: !!pending, onChange: change,
  } }))
  assert.equal(fields()[0].checked, false)
  fields()[0].onChange({ target: { checked: true } })
  assert.equal(attempt, 2)
  assert.equal(fields()[0].checked, true)
  assert.equal(attempt, 2, 'oförändrat val behåller försöket')
  assert.equal(fields({ ...review, buttonValue: 'andra villkor' })[0].checked, false)
  pending = 'unresolved'
  assert.equal(fields()[0].disabled, true)
  assert.equal(fields().find(input => input.type === 'hidden').value, receipt.sha256)
  fields()[0].onChange({ target: { checked: false } })
  assert.equal(attempt, 2)
  pending = null
  submissionState.keepPendingAttempt = true
  fields()[0].onChange({ target: { checked: false } })
  assert.equal(attempt, 2, 'ett okänt utfall skyddas även utan webbläsarlagring')
  submissionState.keepPendingAttempt = false
  fields()[0].onChange({ target: { checked: false } })
  assert.equal(attempt, 3)
  assert.equal(fields()[0].checked, false)
})

test('mätmetoden gäller bara den visade texten, metoden och beställningen', async () => {
  const { checkoutReview, readCheckout } = await import('../lib/website/orderConfirmation.ts')
  const method = { code:'Z04', label:'Kvartsmätning', text:'Elen mäts varje kvart.' }
  const other = { code:'Z03', label:'Nätägaren avgör', text:'Nätägaren avgör hur elen mäts.' }
  const current = bundle(terms)
  current.raw.metering_method = method
  const view = checkoutReview(current)
  const data = new FormData()
  const check = () => readCheckout('private','consumption','test',data,async () => current)
  assert.equal(await check(), null)
  data.set('payment_obligation', view.methods[0].buttonValue)
  data.set('requested_metering_method','Z04')
  assert.deepEqual((await check()).metering,{requested_metering_method:'Z04',metering_method_text:method.text})
  current.raw.metering_method = { ...method, text:'Nya villkor.' }
  assert.equal(await check(),null)
  delete current.raw.metering_method
  current.raw.metering_method_options = [method, other]
  const options = checkoutReview(current)
  assert.equal(await check(),null)
  data.set('payment_obligation',options.methods[1].buttonValue)
  assert.equal(await check(),null)
  data.set('requested_metering_method','Z03')
  assert.equal((await check()).metering.metering_method_text,other.text)
  data.append('requested_metering_method','Z03')
  assert.equal(await check(),null)
  const html = renderToStaticMarkup(React.createElement(OrderButton, {review:options.orderReview, methods:options.methods, choice:emptyChoice}))
  assert.equal((html.match(/type="radio"/g) ?? []).length,2)
  assert.doesNotMatch(html,/checked=/)
  assert.match(html, /<button[^>]+disabled/)
  const fixed = renderToStaticMarkup(React.createElement(OrderButton, {review:view.orderReview, methods:view.methods, choice:emptyChoice}))
  assert.ok(fixed.indexOf(method.text)>=0 && fixed.indexOf(method.text)<fixed.indexOf('<button'))
  assert.match(fixed, /name="requested_metering_method" value="Z04"/)
})
test('företaget lämnar mätbesked utan privat betalningsbekräftelse', async () => {
  const { checkoutReview, readCheckout } = await import('../lib/website/orderConfirmation.ts')
  const current = bundle(terms)
  current.raw.metering_method = {code:'Z03',label:'Nätägaren avgör',text:'Nätägaren avgör hur elen mäts.'}
  const data = new FormData()
  data.set('requested_metering_method','Z03')
  data.set('metering_confirmation',checkoutReview(current).methods[0].buttonValue)
  const check = () => readCheckout('business','consumption','test',data,async () => current)
  assert.deepEqual(await check(),{order:{},metering:{requested_metering_method:'Z03',metering_method_text:current.raw.metering_method.text}})
  delete current.raw.metering_method
  assert.equal(await check(),null)
  assert.deepEqual(await readCheckout('business','consumption','test',new FormData(),async () => current),{order:{}})
  assert.deepEqual(await readCheckout('private','production','test',new FormData(),assert.fail),{order:{}})
})
