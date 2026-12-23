export const statusLabels = {
  open: 'Öppet',
  waiting_on_internal: 'Under behandling',
  waiting_on_customer: 'Väntar på kund',
  resolved: 'Löst',
  closed: 'Avslutat',
}

export const priorityLabels = {
  urgent: 'Brådskande',
  high: 'Hög',
  normal: 'Normal',
  low: 'Låg',
}

export function isTicketStatus(value: unknown): value is keyof typeof statusLabels {
  return typeof value === 'string' && Object.hasOwn(statusLabels, value)
}

export function isTicketPriority(value: unknown): value is keyof typeof priorityLabels {
  return typeof value === 'string' && Object.hasOwn(priorityLabels, value)
}
