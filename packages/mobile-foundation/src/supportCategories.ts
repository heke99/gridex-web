export const supportCategories = [
  { value: 'general', label: 'Allmänt' },
  { value: 'invoice', label: 'Faktura' },
  { value: 'move', label: 'Flytt' },
  { value: 'contract', label: 'Avtal' },
] as const;
export type SupportCategory = (typeof supportCategories)[number]['value'];

export function isSupportCategory(value: unknown): value is SupportCategory {
  return supportCategories.some(category => category.value === value);
}
