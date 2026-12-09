import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { verifyMobileReleaseManifest } from '../lib/mobile/releaseManifest.ts';

const [documentPath, privateKeyPath] = process.argv.slice(2);
if (!documentPath || !privateKeyPath) {
  throw new Error('Usage: npm run --silent mobile:sign-release -- release.json /path/to/ed25519-private.pem');
}
const [document, privatePem] = await Promise.all([readFile(documentPath), readFile(privateKeyPath)]);
const privateKey = createPrivateKey(privatePem);
if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('The release manifest requires an Ed25519 key');
const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64url');
const envelope = JSON.stringify({ payload: document.toString('base64url'), signature: sign(null, document, privateKey).toString('base64url') });
if (!verifyMobileReleaseManifest(envelope, publicKey, Date.now())) throw new Error('The signed release manifest failed validation');
console.error(`GRIDEX_MOBILE_RELEASE_PUBLIC_KEY=${publicKey}`);
console.log(envelope);
