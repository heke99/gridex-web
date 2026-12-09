import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { customerContractVersion } from './customer-contract-version.mjs';

const consumptionVersion = JSON.parse(readFileSync(new URL('../../docs/openapi/customer-consumption-v1.json', import.meta.url), 'utf8')).info.version;

function candidate(kind, environment) {
  assert.ok(kind === 'customer' || kind === 'consumption');
  const { QUALIFICATION_WEB_COMMIT: webCommit, GRIDEX_OPS_COMMIT: opsCommit } = environment;
  assert.match(webCommit ?? '', /^[a-f0-9]{40}$/);
  assert.match(opsCommit ?? '', /^[a-f0-9]{40}$/);
  return { webCommit, opsCommit, contractVersion: customerContractVersion, ...(kind === 'consumption' && { consumptionVersion }) };
}

export function assertIosTerminal(receipt, kind, environment = process.env) {
  for (const [key, value] of Object.entries(candidate(kind, environment))) assert.equal(receipt?.[key], value);
  assert.equal(receipt.status, 'success');
  if (kind === 'consumption') assert.equal(receipt.cleanupVerified, true);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [action, kind, path] = process.argv.slice(2);
  if (action === 'verify') assertIosTerminal(JSON.parse(readFileSync(path, 'utf8')), kind);
  else if (action === 'record') {
    const clean = kind !== 'consumption' || process.env.CLEANUP_RESULT === '0';
    const status = clean && process.env.IOS_RESULT === 'success' ? 'success' : 'failure';
    writeFileSync(path, JSON.stringify({ ...candidate(kind, process.env), status,
      ...(kind === 'consumption' && { cleanupVerified: clean }) }) + '\n');
  } else throw Error('Unknown iOS receipt operation');
}
