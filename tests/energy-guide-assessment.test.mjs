import test from 'node:test'
import assert from 'node:assert/strict'
import { assessmentVersion, assessProfile, emptyProfile, validateProfile } from '../lib/energy-guide/assessment.ts'

test('unknown electricity consumption stays unknown and prompts the customer to find the bill', () => {
  const result = assessProfile(emptyProfile)
  assert.equal(result.version, assessmentVersion)
  assert.equal(result.profile.annualKwh, null)
  assert.ok(result.missing.includes('Din årsförbrukning från elhandelsfakturan'))
  assert.deepEqual(result.recommendations.map(item => item.id), ['overview'])
  assert.match(result.availability, /Inget avtal tecknas/)
  assert.equal('savings' in result, false)
  assert.equal('commands' in result, false)
})

test('an EV, heat pump and solar setup keeps the published recommendations and local routes', () => {
  const result = assessProfile({
    ...emptyProfile,
    area: 'SE3',
    annualKwh: 18_000,
    charger: 'yes',
    ev: 'yes',
    fuseAmps: 20,
    goals: ['cost', 'peaks'],
    heating: 'heat_pump',
    solar: 'yes',
    solarKwp: 10,
    tariff: 'quarterly',
  })
  assert.deepEqual(result.recommendations.map(item => [item.id, item.href]), [
    ['ev', '/laddning'],
    ['energy', '/guider/energieffektivisera-hemmet'],
    ['peaks', '/guider/styr-din-elanvandning'],
    ['tariff', '/elavtal/kvartspris-el'],
  ])
  assert.match(result.recommendations[0].nextStep, /Kompatibilitet behöver verifieras/)
  assert.match(result.recommendations[2].nextStep, /20 A/)
  assert.equal(result.profile.annualKwh, 18_000)
})

test('tenants see the permission requirement and entered zero consumption stays zero', () => {
  const result = assessProfile({
    ...emptyProfile, annualKwh: 0, tenure: 'tenant', solar: 'yes', battery: 'yes', goals: ['cost'],
  })
  assert.equal(result.profile.annualKwh, 0)
  assert.ok(result.missing.some(item => item.includes('godkänna installationer')))
  assert.ok(result.missing.some(item => item.includes('installerade effekt')))
  assert.ok(result.missing.some(item => item.includes('batteriets')))
  assert.equal(result.recommendations.find(item => item.id === 'tariff')?.href, '/elavtal/jamfor-elavtal')
})

test('profiles reject unknown fields, invalid values and conflicting equipment sizes', () => {
  const invalid = [
    { customerId: 'other' }, { partner: 'gridex' }, { annualKwh: '' }, { annualKwh: NaN }, { annualKwh: Infinity },
    { annualKwh: -1 }, { fuseAmps: '16' }, { solarKwp: 10 }, { batteryKwh: 10 },
    { goals: ['cost', 'cost'] }, { home: 'unrecognised' },
  ]
  for (const patch of invalid) {
    assert.throws(() => validateProfile({ ...emptyProfile, ...patch }))
  }
  const input = { ...emptyProfile, goals: ['cost'] }
  const normalized = validateProfile(input)
  input.goals.push('peaks')
  assert.deepEqual(normalized.goals, ['cost'])
})

test('an unfinished draft can restore an empty goal selection while a result requires a goal', () => {
  const input = { ...emptyProfile, goals: [] }
  assert.deepEqual(validateProfile(input, { draft: true }).goals, [])
  assert.throws(() => assessProfile(input), /Välj minst ett mål/)
})
