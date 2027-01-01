import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { parseOpsPublicContractsPayload } from '../lib/ops/client.ts'

const body = JSON.parse(readFileSync(new URL('./fixtures/public-contracts.ops-verified-variable.json', import.meta.url)))
const expected = { accepted: true, risk_information_version: 'dynpris-risk-2026-12' }
for (const [type, interval, needed] of [
  ['variable_hourly', 'hourly', true], ['variable_quarterly', 'quarterly', true],
  ['mixed', 'hourly', true], ['mixed', 'quarterly', true], ['mixed', 'monthly', false],
  ['mixed', undefined, true], ['variable_monthly', 'monthly', false], ['portfolio', 'hourly', false],
  ['fixed', 'quarterly', false],
]) test(`${type} / ${interval ?? 'saknat intervall'}`, async () => {
  const { requiresDynamicPriceConsent, readDynamicPriceConsent } = await import('../lib/website/dynamicPriceConsent.ts')
  const offer = { contract_type: type, pricing: { interval_resolution: interval } }
  assert.equal(requiresDynamicPriceConsent(offer), needed)
  const data = new FormData()
  data.set('legal_acceptance:terms', 'on')
  assert.deepEqual(readDynamicPriceConsent(needed, data), needed ? null : {})
  data.set('dynamic_price_consent', 'old')
  assert.deepEqual(readDynamicPriceConsent(needed, data), needed ? null : {})
  data.set('dynamic_price_consent', expected.risk_information_version)
  assert.deepEqual(readDynamicPriceConsent(needed, data), needed ? { consents: { dynamic_price_consent: expected } } : {})
})
test('katalogen behåller mixavtalets intervall från prisunderlaget', () => {
  for (const interval of ['monthly','hourly','quarterly']) {
    const feed = structuredClone(body)
    const row = feed.data[0]
    row.contract_type = 'mixed'
    row.price_options[0].contract_type = row.price_options[0].price_type = 'mixed'
    row.pricing_snapshot = { interval_resolution: interval }
    assert.equal(parseOpsPublicContractsPayload(feed).contracts[0]?.dynamicPriceRequired, interval !== 'monthly')
  }
})

test('risktext före en egen obligatorisk ruta, aldrig ärvd från andra godkännanden', async () => {
  const { default: ts } = await import('typescript')
  const { runInNewContext } = await import('node:vm')
  const { default: React } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const risk = await import('../lib/website/dynamicPriceConsent.ts')
  const form = ts.createSourceFile('form.tsx', readFileSync('components/signup/CustomerApplicationForm.tsx', 'utf8'), ts.ScriptTarget.Latest, true)
  const declarations = {}
  let section
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) declarations[node.name.getText(form)] = node.initializer.getText(form)
    if (ts.isJsxExpression(node) && node.expression?.getText(form).startsWith('dynamicPriceRequired &&')) section = node.expression.getText(form)
    ts.forEachChild(node, visit)
  }
  visit(form)
  const code = ['dynamicPriceRequired', 'consentScope', 'consents', 'dynamicAccepted', 'allConsentsAccepted', 'submitDisabled']
    .map(name => `const ${name} = ${declarations[name]};`).join('\n')
  const script = ts.transpileModule(`function review(selectedContract, consentState, quoteContext, customerType = 'private', companySignerAuthorized = false) {
    ${code}
    return { consentScope, submitDisabled, element: (${section}) }
  }`, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText
  let change
  const review = runInNewContext(script + '\nreview', {
    React, ...risk, canSubmit: true, legalReady: true, hasPricingPreview: true, previousAttemptUnresolved: false,
    legalBundle: { bundleVersion: 'v1' }, legalRequirements: [], updateConsent: (key, value) => { change = { [key]: value } },
  })
  const offer = { offerReference: 'a', dynamicPriceRequired: true }
  const quote = { quote_attempt_id: 'q' }
  const first = review(offer, { scope: '', values: {} }, quote)
  const current = { scope: first.consentScope, values: { terms: true, power_of_attorney: true } }
  const result = review(offer, current, quote)
  assert.equal(result.submitDisabled, true)
  const html = renderToStaticMarkup(result.element)
  const checkbox = html.indexOf('<input')
  assert.equal((html.match(/type="checkbox"/g) ?? []).length, 1)
  assert.match(html, /name="dynamic_price_consent"/)
  assert.match(html, /required=""/)
  assert.doesNotMatch(html, /checked=""/)
  assert.equal(risk.DYNAMIC_PRICE_RISK_INFORMATION.length, 4)
  for (const text of risk.DYNAMIC_PRICE_RISK_INFORMATION) assert.ok(html.slice(0, checkbox).includes(text))
  result.element.props.children.at(-1).props.children[0].props.onChange({ target: { checked: true } })
  Object.assign(current.values, change)
  assert.equal(review(offer, current, quote).submitDisabled, false)
  assert.equal(review(offer, current, quote, 'business', false).submitDisabled, true)
  assert.equal(review(offer, current, quote, 'business', true).submitDisabled, false)
  assert.equal(review(offer, current, { quote_attempt_id: 'new' }).submitDisabled, true)
  assert.equal(review({ ...offer, dynamicPriceRequired: false }, current, quote).element, false)
})
