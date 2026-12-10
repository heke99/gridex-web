import { customerAppWebPath, type ChargingAppTarget } from '../../../packages/mobile-foundation/src/customerAppLink';

/** Configured origin and prefix only; never accept a URL supplied by API data. */
export function customerEndpoint(origin: string | undefined, suffix: string, cursor?: string, prefix = '/api/mobile/customer'): string {
 const url = new URL(origin ?? '');
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw new Error('Invalid customer origin');
 if(!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(prefix))throw new Error('Invalid customer API prefix');
 if(!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(suffix))throw new Error('Invalid customer resource path');
 url.pathname=`${prefix}/${suffix}`;
 if(cursor!==undefined){if(!cursor||cursor.length>2048)throw new Error('Invalid cursor');url.searchParams.set('cursor',cursor);}
 return url.href;
}

export function chargingWebUrl(origin: string | undefined, target?: ChargingAppTarget): string {
 return new URL(target ? customerAppWebPath(target) : '/mina-sidor/laddning', customerEndpoint(origin, 'contracts')).href;
}

export function contractWebUrl(origin: string, action: 'signup' | 'contracts' | 'support' | 'documents', contractReference?: string): string {
 const paths = { signup: '/teckna', contracts: '/dashboard/contracts', support: '/dashboard/support', documents: '/dashboard/documents' };
 const url = new URL(paths[action], customerEndpoint(origin, 'contracts'));
 if (contractReference !== undefined) {
  if (action === 'signup' || !/^[A-Za-z0-9_-]{1,240}$/.test(contractReference)) throw new Error('Invalid contract reference');
  url.searchParams.set('contract', contractReference);
 }
 return url.href;
}

export function moveOutWebUrl(origin: string | undefined, facilityReference: string): string {
  const url = new URL('/dashboard#flyttanmalan', customerEndpoint(origin, 'sites'))
  url.searchParams.set('flytt', facilityReference)
  return url.href
}
