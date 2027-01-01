import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

const maxPdfBytes = 15 * 1024 * 1024;

export function archivePdfPath(base: string, verification: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(verification)) throw new Error('Invalid archive reference');
  return base + '/' + encodeURIComponent(verification);
}

export async function verifiedArchiveBytes(response: Response, verification: string, digest: string) {
  if (response.status !== 200 || response.redirected || !/^[a-f0-9]{64}$/.test(digest) ||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf' ||
    response.headers.get('x-gridex-verification-reference') !== verification ||
    response.headers.get('x-gridex-document-sha256') !== digest ||
    Number(response.headers.get('content-length')) > maxPdfBytes) throw new Error('Unverified document');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length || bytes.length > maxPdfBytes || bytesToHex(sha256(bytes)) !== digest) throw new Error('Invalid document');
  return bytes;
}

/** Never hand an authenticated URL or a bearer token to another application. */
export async function shareArchivePdf(bytes: Uint8Array, current: () => boolean) {
  const [{ File, Paths }, sharing, { randomUUID }] = await Promise.all([
    import('expo-file-system'), import('expo-sharing'), import('expo-crypto'),
  ]);
  if (!await sharing.isAvailableAsync()) throw new Error('Sharing unavailable');
  if (!current()) return;
  const file = new File(Paths.cache, 'fullmakt-' + randomUUID() + '.pdf');
  try {
    file.create();
    file.write(bytes);
    if (current()) await sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Spara eller dela fullmakten' });
  } finally {
    if (file.exists) file.delete();
  }
}
