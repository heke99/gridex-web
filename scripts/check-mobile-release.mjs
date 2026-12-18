import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../apps/mobile/', import.meta.url))
const profile = process.argv[2]
assert.ok(['internal', 'store'].includes(profile), 'Choose internal or store')
const build = JSON.parse(readFileSync(resolve(root, 'eas.json'), 'utf8')).build[profile]
const channel = profile === 'store' ? 'gridex-production' : 'gridex-preview'
assert.equal(build.channel, channel)
assert.equal(build.env.GRIDEX_NATIVE_BUILD_PROFILE, profile)
assert.equal(build.env.GRIDEX_OTA_ENABLED, 'true')
const env = { ...process.env, ...build.env, EXPO_NO_TELEMETRY:'1', EXPO_NO_DOTENV:'1' }
delete env.EAS_BUILD_PLATFORM
const config = JSON.parse(execFileSync(process.execPath, ['node_modules/expo/bin/cli','config','--json'], {
  cwd:root, env, encoding:'utf8', stdio:['ignore','pipe','inherit'],
}))
const updates = config.updates
assert.equal(updates.enabled, true)
assert.equal(updates.requestHeaders['expo-channel-name'], channel)
assert.equal(updates.url, 'https://u.expo.dev/' + config.extra.eas.projectId)
assert.equal(updates.useEmbeddedUpdate, true)
assert.equal(config.runtimeVersion.policy, 'fingerprint')
assert.equal(updates.codeSigningMetadata.alg, 'rsa-v1_5-sha256')
const cert = new X509Certificate(readFileSync(resolve(root, updates.codeSigningCertificate)))
const expected = process.env.GRIDEX_OTA_CERT_SHA256?.replaceAll(':','').toUpperCase()
assert.ok(expected && /^[A-F0-9]{64}$/.test(expected), 'Provide the approved public certificate SHA-256 in GRIDEX_OTA_CERT_SHA256')
if (cert.fingerprint256.replaceAll(':','') !== expected) throw Error('Unexpected OTA certificate')
console.log(JSON.stringify({profile,channel,version:config.version,ios:config.ios.bundleIdentifier,
  android:config.android.package,keyId:updates.codeSigningMetadata.keyid,certificateExpires:cert.validTo}))
