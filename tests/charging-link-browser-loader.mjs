const browserSession = new URL('./fixtures/gridex-link-browser-session.mjs', import.meta.url).href;

export async function resolve(specifier, context, next) {
  if (context.parentURL?.includes('/app/api/charging/link/') &&
      (specifier === '@/lib/customerPortal/service' || specifier === 'next/headers')) {
    return { url: browserSession, shortCircuit: true };
  }
  return next(specifier, context);
}
