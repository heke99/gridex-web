import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const schema = JSON.parse(readFileSync(new URL('../../docs/openapi/customer-portal-v1.json', import.meta.url), 'utf8'));
export const customerContractVersion = schema.info?.version;
assert.equal(typeof customerContractVersion, 'string');
assert.ok(customerContractVersion.length > 0);
