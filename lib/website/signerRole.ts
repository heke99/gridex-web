export function validSignerRole(value: unknown): value is string {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return false
  const length = Array.from(value.trim()).length
  return length >= 2 && length <= 100
}
