export const chargingPwaScope = '/laddning'
export const chargingPwaManifest = `${chargingPwaScope}/manifest.webmanifest`
export const chargingPwaWorker = `${chargingPwaScope}/pwa-worker.js`

export const chargingPwaIcons = [192, 512].map((size) => ({
  src: `/charging/install-${size}.png`,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose: 'any',
}))

export function chargingPwaEnabled() {
  return process.env.GRIDEX_CHARGING_PWA_ENABLED === 'true'
}
