const storageKey = 'gridex.checkout.pending-attempt.v1'
const changeEvent = 'gridex:checkout-pending-attempt'
const attemptIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isCheckoutAttemptId(value: string): boolean {
  return attemptIdPattern.test(value)
}

export function readPendingCheckoutAttempt(): string | null {
  try {
    const saved = window.sessionStorage.getItem(storageKey)
    return saved && isCheckoutAttemptId(saved) ? saved : null
  } catch {
    return null
  }
}

export function rememberPendingCheckoutAttempt(attemptId: string): void {
  if (!isCheckoutAttemptId(attemptId)) return
  try {
    window.sessionStorage.setItem(storageKey, attemptId)
    window.dispatchEvent(new Event(changeEvent))
  } catch {
    // Storage may be unavailable. The form's existing in-memory retry still works.
  }
}

export function settleCheckoutAttempt(
  attemptId: string,
  previous: string | null,
  result: { keepPendingAttempt?: boolean; confirmedTerminalFailure?: boolean },
): void {
  // A retry can itself fail validation or have a changed payload while the
  // original submission is still being processed. Only its final rejection settles it.
  if (result.keepPendingAttempt || (previous && !result.confirmedTerminalFailure)) return
  clearPendingCheckoutAttempt(attemptId)
}

export function clearPendingCheckoutAttempt(attemptId: string): void {
  if (readPendingCheckoutAttempt() !== attemptId) return
  try {
    window.sessionStorage.removeItem(storageKey)
    window.dispatchEvent(new Event(changeEvent))
  } catch {
    // Do not manufacture a terminal receipt or discard a different attempt.
  }
}

export function subscribeToPendingCheckoutAttempt(listener: () => void): () => void {
  window.addEventListener(changeEvent, listener)
  return () => window.removeEventListener(changeEvent, listener)
}
