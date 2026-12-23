import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { sha, fetchManifestSpecification, readSupplement } from '../scripts/openapi-common.mjs'
import { compareContractVersions } from '../lib/ops/contractCompatibility.ts'

for (const name of ['poa-archive-v1.json', 'customer-consumption-v1.json']) {
  const local = await readSupplement(name, 'local')
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async url => {
      assert.equal(url, 'https://app.gridex.se/api/v1/openapi/' + name)
      return new Response(local.rawText + ' ', { headers: { 'Content-Type': 'application/json' } })
    }
    await assert.rejects(() => readSupplement(name, 'live'), /SHA-256 mismatch/)
  } finally { globalThis.fetch = originalFetch }
}

const websiteRaw = await readFile(new URL('../docs/openapi/website-integration-v1.json', import.meta.url), 'utf8')
const portalRaw = await readFile(new URL('../docs/openapi/customer-portal-v1.json', import.meta.url), 'utf8')
const manifest = JSON.parse(await readFile(new URL('../docs/openapi/manifest.json', import.meta.url), 'utf8'))
const release = JSON.parse(await readFile(new URL('../docs/openapi/release-manifest.json', import.meta.url), 'utf8'))
const websiteTypes = await readFile(new URL('../lib/ops/generated/website-api.d.ts', import.meta.url), 'utf8')
const portalTypes = await readFile(new URL('../lib/ops/generated/customer-portal-api.d.ts', import.meta.url), 'utf8')
const syncScript = await readFile(new URL('../scripts/sync-openapi.mjs', import.meta.url), 'utf8')
const website = JSON.parse(websiteRaw)
const portal = JSON.parse(portalRaw)

assert.equal(website.info.version, release.release_version)
assert.equal(portal.info.version, release.release_version)
assert.equal(website['x-contract-schema-version'], release.runtime_contract_version)
assert.equal(portal['x-contract-schema-version'], release.runtime_contract_version)
assert.equal(release.website_openapi_version, release.release_version)
assert.equal(release.customer_portal_openapi_version, release.release_version)
assert.equal(compareContractVersions(release.release_version, release.runtime_contract_version).newerThanLocal, false)
assert.match(release.release_version, /^\d{4}-\d{2}-\d{2}\.\d+$/)
const minimumVersion = compareContractVersions(release.release_version, release.minimum_tenant_integration_version)
assert.equal(minimumVersion.parseable, true, 'minimum tenant version must be a valid contract version')
assert.equal(minimumVersion.newerThanLocal, false, 'minimum tenant version cannot exceed the release')
for (const spec of [website, portal]) {
  assert.equal(spec.components.schemas.OpenApiReleaseManifest.properties.minimum_tenant_integration_version.const,
    release.minimum_tenant_integration_version, 'each specification must declare the published compatibility floor')
}
assert.equal(release.specifications.website.contract_version, release.release_version)
assert.equal(release.specifications.customer_portal.contract_version, release.release_version)
assert.equal(release.specifications.website.sha256, sha(websiteRaw))
assert.equal(release.specifications.customer_portal.sha256, sha(portalRaw))
assert.equal(manifest.contract_version, release.release_version)
assert.equal(manifest.specifications['website-integration-v1.json'].sha256, sha(websiteRaw))
assert.equal(manifest.specifications['customer-portal-v1.json'].sha256, sha(portalRaw))
assert.match(websiteTypes, new RegExp(`Contract version: ${release.release_version.replaceAll('.', '\\.')}`))
assert.match(websiteTypes, new RegExp(`Source SHA-256: ${sha(websiteRaw)}`))
assert.match(portalTypes, new RegExp(`Contract version: ${release.release_version.replaceAll('.', '\\.')}`))
assert.match(portalTypes, new RegExp(`Source SHA-256: ${sha(portalRaw)}`))

const notificationList = portal.paths['/api/v1/customer/notifications'].get
const notificationQuery = notificationList.parameters
  .map(parameter => parameter.$ref?.startsWith('#/components/parameters/')
    ? portal.components.parameters[parameter.$ref.split('/').at(-1)]
    : parameter)
  .filter(parameter => parameter?.in === 'query')
  .map(parameter => parameter.name)
assert.ok(notificationQuery.includes('cursor'), 'the customer inbox must accept an OPS continuation cursor')
assert.ok(notificationQuery.includes('limit'), 'the customer inbox must support a bounded page size')
const portalPage = portal.components.schemas.PortalPage
assert.ok(portalPage.required.includes('has_more'))
assert.ok(portalPage.required.includes('next_cursor'))

assert.match(syncScript, /GRIDEX_WEBSITE_OPENAPI_SHA256/)
assert.match(syncScript, /GRIDEX_CUSTOMER_PORTAL_OPENAPI_SHA256/)
assert.match(syncScript, /websiteSpecification\.sha256/)
assert.match(syncScript, /portalSpecification\.sha256/)
assert.match(syncScript, /GRIDEX_MINIMUM_TENANT_INTEGRATION_VERSION/)
assert.match(syncScript, /releaseManifest\.minimum_tenant_integration_version/)

const priceOption = website.components.schemas.ContractPriceOption
assert.ok(priceOption.required.includes('is_default'))
assert.ok(priceOption.required.includes('default'))
assert.equal(priceOption.properties.is_default.type, 'boolean')
assert.equal(priceOption.properties.default.deprecated, true)
assert.equal(priceOption.properties.area_prices.type, 'array')
assert.equal(priceOption.properties.area_prices.minItems, undefined)

const energyResolution = website.components.schemas.WebsiteEnergyAreaResolution
assert.ok(energyResolution.required.includes('price_area_assurance'))
assert.equal(energyResolution.properties.price_area_assurance.$ref, '#/components/schemas/PriceAreaAssurance')
assert.deepEqual(website.components.schemas.PriceAreaAssurance.required, [
  'status',
  'price_area',
  'confidence',
  'source',
  'candidate_count',
  'unique_price_area_count',
  'source_version',
  'evidence',
])

const legal = website.components.schemas.WebsiteLegalBlock
assert.ok(legal.required.includes('legal_bundle_version_id'))
assert.ok(legal.required.includes('module_versions'))
assert.ok(legal.required.includes('customer_documents'))
assert.ok(legal.required.includes('power_of_attorney_version_id'))
assert.equal(legal.properties.customer_documents.type, 'array')
assert.equal(legal.properties.customer_documents.minItems, 1)
assert.equal(legal.properties.customer_documents.maxItems, 3)
assert.equal(legal.properties.customer_documents.items.$ref, '#/components/schemas/CustomerLegalDocument')

const customerLegalDocument = website.components.schemas.CustomerLegalDocument
assert.deepEqual(customerLegalDocument.required, [
  'requirement_code',
  'document_type',
  'title',
  'description',
  'required',
  'acceptance_mode',
  'document_reference',
  'document_version',
  'document_hash',
  'document_url',
  'legal_bundle_version_id',
  'module_keys',
  'source_document_ids',
  'primary_document_id',
  'sort_order',
])
assert.deepEqual(customerLegalDocument.properties.requirement_code.enum, [
  'agreement',
  'power_of_attorney',
  'withdrawal',
])
assert.deepEqual(customerLegalDocument.properties.acceptance_mode.enum, ['accept', 'acknowledge'])
assert.deepEqual(customerLegalDocument.properties.document_url.type, ['string', 'null'])
assert.equal(customerLegalDocument.properties.legal_bundle_version_id.format, 'uuid')
assert.equal(customerLegalDocument.properties.module_keys.minItems, 1)
assert.equal(customerLegalDocument.properties.module_keys.uniqueItems, true)
assert.equal(customerLegalDocument.properties.source_document_ids.minItems, 1)
assert.equal(customerLegalDocument.properties.source_document_ids.uniqueItems, true)
assert.equal(customerLegalDocument.properties.source_document_ids.items.format, 'uuid')

const websiteLegalRequirement = website.components.schemas.WebsiteLegalRequirement
assert.equal(websiteLegalRequirement.properties.document_url.type, 'string')
assert.equal(websiteLegalRequirement.properties.document_url.format, 'uri')
const legalBundleRequirements = website.components.schemas.WebsiteLegalBundle.properties.requirements
assert.equal(legalBundleRequirements.minItems, 1)
assert.equal(legalBundleRequirements.maxItems, 3)
assert.equal(legalBundleRequirements.items.$ref, '#/components/schemas/WebsiteLegalRequirement')

const feedMeta = website.paths['/api/v1/website/public-contracts'].get.responses['200']
  .content['application/json'].schema.properties.meta
assert.ok(feedMeta.required.includes('feed_state'))
assert.ok(feedMeta.required.includes('empty_feed_authorization'))
assert.deepEqual(feedMeta.properties.feed_state.enum, ['contracts_present', 'canonical_empty'])
const emptyAuthorizationProperty = feedMeta.properties.empty_feed_authorization
const emptyAuthorization = Array.isArray(emptyAuthorizationProperty.oneOf)
  ? emptyAuthorizationProperty.oneOf.find((candidate) => candidate.type === 'object')
  : emptyAuthorizationProperty
assert.ok(emptyAuthorization)
assert.ok(
  emptyAuthorization.type === 'object' ||
  (Array.isArray(emptyAuthorization.type) && emptyAuthorization.type.includes('object')),
)
assert.equal(emptyAuthorization.additionalProperties, false)
assert.deepEqual(emptyAuthorization.required, [
  'authorized',
  'reason',
  'publication_revision',
  'canonical_source',
  'affected_offer_references',
  'blockers',
])
const moduleSchema = website.components.schemas.LegalBundleDocument
assert.ok(moduleSchema.required.includes('legal_bundle_version_id'))

const invalidDocument = JSON.stringify({ openapi: '3.1.0', info: { version: 'test' }, paths: { '/test': {} } })
await assert.rejects(
  fetchManifestSpecification({
    url: `data:application/json,${encodeURIComponent(invalidDocument)}`,
    sha256: '0'.repeat(64),
  }),
  /SHA-256 mismatch/,
)

console.log('openapi sync contract tests passed')
