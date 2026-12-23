function publicUrl(value, label) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError(`Invalid ${label} URL`); }
  if (typeof value !== 'string' || value.length > 2048 || url.protocol !== 'https:' || url.username || url.password) {
    throw new TypeError(`${label} URL must use HTTPS without credentials`);
  }
  return url.href;
}

/**
 * Public presentation configuration only. Never put tenant credentials here.
 * @param {import("./brand").MobileBrand} input
 * @returns {import("./brand").MobileBrand}
 */
export function defineMobileBrand(input) {
  const fields = ['id', 'displayName', 'supportUrl', 'logoUrl', 'privacyUrl', 'theme'];
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !fields.includes(key))) {
    throw new TypeError('Invalid public brand configuration');
  }
  if (typeof input.id !== 'string' || !/^[a-z][a-z0-9-]{1,47}$/.test(input.id)) {
    throw new TypeError('Invalid brand id');
  }
  if (typeof input.displayName !== 'string' || !input.displayName.trim() || input.displayName.length > 120) {
    throw new TypeError('Invalid display name');
  }
  const tokens = ['canvas', 'surface', 'text', 'muted', 'accent', 'accentText'];
  if (!input.theme || typeof input.theme !== 'object' || Array.isArray(input.theme)
    || Object.keys(input.theme).length !== tokens.length
    || tokens.some(key => typeof input.theme[key] !== 'string' || !/^#[0-9a-f]{6}$/i.test(input.theme[key]))) {
    throw new TypeError('Invalid theme tokens');
  }
  return Object.freeze({
    id: input.id,
    displayName: input.displayName.trim(),
    supportUrl: publicUrl(input.supportUrl, 'Support'),
    ...(input.logoUrl === undefined ? {} : {logoUrl: publicUrl(input.logoUrl, 'Logo')}),
    ...(input.privacyUrl === undefined ? {} : {privacyUrl: publicUrl(input.privacyUrl, 'Privacy')}),
    theme: Object.freeze({ ...input.theme }),
  });
}
