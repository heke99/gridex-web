/** Return the opaque tag used to compare strong and weak HTTP validators. */
export function publicContractOpaqueEtag(value: string | null): string | null {
  return value?.match(/^(?:W\/)?("[\x21\x23-\x7E\x80-\xFF]*")$/)?.[1] ?? null
}

/** Parse both Retry-After forms without shortening the server's requested wait. */
export function retryAfterMilliseconds(value: string | null, now = Date.now()): number | null {
  if (value === null || !value.trim()) return null
  const input = value.trim()
  if (/^\d+$/.test(input)) return Math.min(Number.MAX_SAFE_INTEGER, Number(input) * 1000)
  // HTTP dates, never negative numbers or other Date.parse shorthand.
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(input)) return null
  const timestamp = Date.parse(input)
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : null
}

/** Only for reads and conditional updates that are safe after a lost response. */
export async function retryIdempotentQueueQuery<T extends { status: number; error: unknown }>(
  query: () => PromiseLike<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted()
  const result = await query()
  if (!result.error || ![502, 503, 504, 520, 521, 522, 523, 524].includes(result.status)) return result
  signal?.throwIfAborted()
  await new Promise<void>(resolve => setTimeout(resolve, 250))
  signal?.throwIfAborted()
  return await query()
}

export function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error('Request aborted'))
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    if (signal.aborted) abort()
  })
}

export function fetchWithin(signal: AbortSignal): typeof fetch {
  return (input, init) => {
    const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    return fetch(input, { ...init, signal: requestSignal ? AbortSignal.any([signal, requestSignal]) : signal })
  }
}

/** Bound a body read even if a broken upstream/adapter ignores fetch's signal. */
export async function readBoundedChunks(response: Response, maximum: number, signal?: AbortSignal) {
  const tooLarge = () => new RangeError('Response exceeds the configured byte limit')
  const length = response.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maximum)) {
    void response.body?.cancel().catch(() => undefined)
    throw tooLarge()
  }
  if (!response.body) return { chunks: [] as Uint8Array[], size: 0 }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  const abort = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    if (signal?.aborted) { abort(); throw signal.reason }
    while (true) {
      const chunk = await reader.read()
      if (signal?.aborted) throw signal.reason
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > maximum) { void reader.cancel().catch(() => undefined); throw tooLarge() }
      if (chunk.value.byteLength) chunks.push(chunk.value)
    }
  } finally {
    signal?.removeEventListener('abort', abort)
    reader.releaseLock()
  }
  return { chunks, size }
}

export async function readBoundedBytes(response: Response, maximum: number, signal?: AbortSignal): Promise<Uint8Array> {
  const { chunks, size } = await readBoundedChunks(response, maximum, signal)
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength }
  return result
}
