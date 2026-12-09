import { readFile } from 'node:fs/promises'
import {
  assertOpenApiDocument,
  assertReleaseManifest,
  assertReleaseSpecification,
  fetchManifestSpecification,
  fetchReleaseManifest,
  sha,
  SPECS,
} from './openapi-common.mjs'

const localOnly = process.argv.includes('--local-only')
const manifest = JSON.parse(await readFile('docs/openapi/manifest.json', 'utf8'))

// Consumption is published independently of the website/staff manifest. Pin
// its local schema to the capture used by the runtime compatibility tests.
const consumptionRaw = await readFile('docs/openapi/customer-consumption-v1.json', 'utf8')
const consumptionFixture = JSON.parse(await readFile('tests/fixtures/ops-consumption-responses.json', 'utf8'))
const consumptionVersion = assertOpenApiDocument(JSON.parse(consumptionRaw), 'customer-consumption-v1.json', 'local')
if (sha(consumptionRaw) !== consumptionFixture.contractSHA256) {
  throw new Error('customer-consumption-v1.json differs from its verified OPS response fixtures')
}
console.log(`customer-consumption-v1.json: local snapshot consistent (${consumptionVersion})`)

const contractSource = await readFile('lib/ops/contract.ts', 'utf8')
const contractMatch = contractSource.match(/GRIDEX_API_CONTRACT_VERSION = ['"]([^'"]+)['"]/)
if (!contractMatch) throw new Error('GRIDEX_API_CONTRACT_VERSION is missing from lib/ops/contract.ts')
const sourceContractVersion = contractMatch[1]
const runtimeVersion = sourceContractVersion
const documentationVersion = contractSource.match(/GRIDEX_API_DOCUMENTATION_VERSION = ['"]([^'"]+)['"]/)?.[1]
if (!documentationVersion) throw new Error('Documentation revision missing')
const approvedRelease = assertReleaseManifest(JSON.parse(await readFile('docs/openapi/release-manifest.json', 'utf8')))
if (approvedRelease.release_version !== documentationVersion || approvedRelease.runtime_contract_version !== sourceContractVersion) throw new Error('Approved release does not match configured documentation/runtime revisions')

function semanticDiff(previous, next) {
  const keys = (value) => new Set(Object.keys(value ?? {}))
  const changed = (before, after) => {
    const all = new Set([...keys(before), ...keys(after)])
    return [...all].filter((key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]))
  }
  const paths = changed(previous.paths, next.paths)
  const schemas = changed(previous.components?.schemas, next.components?.schemas)
  return {
    changed_paths: paths.slice(0, 30),
    changed_schemas: schemas.slice(0, 30),
    truncated: paths.length > 30 || schemas.length > 30,
  }
}

let sharedVersion = null
const liveManifest = localOnly ? null : await fetchReleaseManifest()
for (const [specName, typeName] of SPECS) {
  const localRaw = await readFile(`docs/openapi/${specName}`, 'utf8')
  const localSpec = JSON.parse(localRaw)
  const version = assertOpenApiDocument(localSpec, specName, 'local', sharedVersion)
  sharedVersion ??= version
  assertReleaseSpecification(localSpec, approvedRelease, specName)
  if (documentationVersion !== version) {
    throw new Error(`${specName} contract version ${version} does not match lib/ops/contract.ts ${sourceContractVersion}`)
  }
  if (!runtimeVersion || localSpec['x-contract-schema-version'] !== runtimeVersion
    || manifest.runtime_contract_version !== runtimeVersion) throw new Error(`${specName} response schema revision is inconsistent`)
  const localHash = sha(localRaw)
  if (
    manifest.contract_version !== version ||
    manifest.specifications?.[specName]?.sha256 !== localHash
  ) {
    throw new Error(
      `${specName} is not approved by docs/openapi/manifest.json: ` +
      `approved=${manifest.contract_version}/${manifest.specifications?.[specName]?.sha256 ?? 'missing'} ` +
      `local=${version}/${localHash}`,
    )
  }
  const generated = await readFile(`lib/ops/generated/${typeName}`, 'utf8')
  if (!generated.includes(`Contract version: ${version}.`) || !generated.includes(`Source SHA-256: ${localHash}.`)) {
    throw new Error(`${typeName} was not generated from the checked-in ${specName}; run npm run api:generate`)
  }
  if (!localOnly) {
    const manifestKey = specName.startsWith('website') ? 'website' : specName.startsWith('staff') ? 'staff' : 'customer_portal'
    const live = await fetchManifestSpecification(
      liveManifest.specifications[manifestKey],
    )
    const liveSpec = assertReleaseSpecification(live.document, liveManifest, specName)
    const liveVersion = assertOpenApiDocument(liveSpec, specName, 'live')
    if (
      liveVersion !== liveManifest.release_version ||
      liveManifest.release_version !== documentationVersion ||
      liveManifest.runtime_contract_version !== sourceContractVersion
    ) {
      throw new Error(
        `${specName} release mismatch: local=${sourceContractVersion} manifest=${liveManifest.release_version} live=${liveVersion}`,
      )
    }
    if (live.rawText !== localRaw) {
      throw new Error(
        `${specName} drift detected: old_version=${version} new_version=${liveVersion} ` +
        `old_hash=${localHash} new_hash=${live.sha256} ` +
        `semantic_diff=${JSON.stringify(semanticDiff(localSpec, liveSpec))}`,
      )
    }
  }
  console.log(`${specName}: ${localOnly ? 'local snapshot/types consistent' : 'no live drift'} (${version})`)
}
const staff = JSON.parse(await readFile('docs/openapi/staff-v1.json', 'utf8'))
const staffRuntime = JSON.parse(await readFile('lib/staff-api/contract.json', 'utf8'))
if (JSON.stringify(staff.components) !== JSON.stringify(staffRuntime.components)) {
  throw new Error('Staff runtime schemas differ from the synchronized Staff API contract')
}
if (staffRuntime.source_sha256 !== sha(await readFile('docs/openapi/staff-v1.json', 'utf8'))
  || staffRuntime.runtime_version !== runtimeVersion || staffRuntime.documentation_version !== documentationVersion) {
  throw new Error('Staff runtime source provenance is inconsistent')
}
