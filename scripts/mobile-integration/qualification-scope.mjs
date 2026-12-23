import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const shared = /^(?:apps\/mobile\/|packages\/mobile-foundation\/|lib\/(?:mobile|ops|supabase|customerPortal)\/|app\/api\/mobile\/config\/|docs\/openapi\/|supabase\/migrations\/|package(?:-lock)?\.json$|env\.example$)/;
const customer = /^(?:app\/api\/(?:mobile\/customer|web\/customer(?:-portal)?|customer-support|internal\/customer-portal)\/|app\/(?:dashboard|login|auth|webhooks)\/|components\/customer\/|lib\/support\/|packages\/customer-backend\/(?:handler|projection|package)\.|scripts\/mobile-integration\/|\.github\/workflows\/mobile-customer-qualification\.yml$)/;
const consumption = /^(?:app\/api\/(?:mobile|web)\/customer\/(?:consumption|metering|sites)|packages\/customer-backend\/|scripts\/consumption-integration\/|tests\/mobile-consumption-|\.github\/workflows\/mobile-consumption-qualification\.yml$)/;
const portability = /^(?:packages\/charging-optimizer\/|tests\/energy-plan\.test\.mjs$|tests\/mobile-|docs\/mobile\/|scripts\/(?:export-mobile|check-mobile-readiness|verify-mobile)|\.github\/workflows\/mobile-portability\.yml$)/;

export function qualificationScope(files) {
  const relevant = (pattern) => files.some(file => pattern.test(file));
  const common = relevant(shared);
  const customerSelected = common || relevant(customer);
  const consumptionSelected = common || relevant(consumption);
  return { customer: customerSelected, consumption: consumptionSelected, portability: customerSelected || consumptionSelected || relevant(portability) };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { BASE_COMMIT, HEAD_COMMIT, GITHUB_OUTPUT, OPS_COMMIT } = process.env;
  const validCommit = /^[0-9a-f]{40}$/;
  assert.match(HEAD_COMMIT ?? '', validCommit);
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), HEAD_COMMIT);
  if (BASE_COMMIT) assert.match(BASE_COMMIT, validCommit);
  const files = BASE_COMMIT
    ? execFileSync('git', ['diff', '--name-only', '-z', `${BASE_COMMIT}...${HEAD_COMMIT}`], { encoding: 'utf8' }).split('\0').filter(Boolean)
    : ['apps/mobile/package.json'];
  const scope = qualificationScope(files);
  if (scope.portability && OPS_COMMIT) assert.match(OPS_COMMIT, validCommit, 'GRIDEX_QUALIFICATION_OPS_COMMIT must be a full commit identifier');
  const outputs = { ...scope, native: Boolean(OPS_COMMIT) };
  appendFileSync(GITHUB_OUTPUT, Object.entries(outputs).map(([name, selected]) => `${name}=${selected}\n`).join(''));
  process.stdout.write(`${JSON.stringify(outputs)}\n`);
}
