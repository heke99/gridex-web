import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import PDFDocument from 'pdfkit'

process.env.GRIDEX_API_KEY = 'gridex_live_synthetic_poa_consumer'
process.env.GRIDEX_OPS_API_URL = 'https://app.gridex.se/api/v1'
process.env.GRIDEX_OPS_TIMEOUT_MS = '1000'
process.env.VERCEL_ENV = 'production'
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
process.env.GRIDEX_CUSTOMER_ASSERTION_PRIVATE_KEY = keys.privateKey.export({ format: 'pem', type: 'pkcs8' })
process.env.GRIDEX_CUSTOMER_ASSERTION_KEY_ID = 'synthetic-kid'
process.env.GRIDEX_CUSTOMER_ASSERTION_ISSUER = 'https://gridex.synthetic.invalid'
process.env.GRIDEX_CUSTOMER_ASSERTION_AUDIENCE = 'synthetic-ops'
const user = '11111111-1111-4111-8111-111111111111'
const reference = 'poa_verification_synthetic-archive-12345678'
const listPath = '/api/v1/customer/powers-of-attorney/evidence'
const pdf = await new Promise((resolve, reject) => {
  const doc = new PDFDocument(), chunks = []
  doc.on('data', chunk => chunks.push(chunk)); doc.on('error', reject)
  doc.on('end', () => resolve(Buffer.concat(chunks)))
  doc.text('Synthetic archive proof'); doc.end()
})
const hash = createHash('sha256').update(pdf).digest('hex')
const summary = { power_of_attorney_reference: 'poa_synthetic12345678901234567890', verification_reference: reference,
  consent_status: 'signed', archive_status: 'archived_unverified', archived_sha256: hash,
  download_url: `${listPath}/${reference}?format=pdf` }
const listing = () => ({ data: [{ ...summary }], page: { limit: 20, offset: 0, returned: 1, has_more: false, next_cursor: null },
  request_id: 'synthetic-request', contract_schema_version: '2026-10-09.1' })
const detail = () => ({ data: { ...summary, archive_integrity: 'verified', sha256: hash, submitted_sha256_matches: false,
  accepted_at: null, accepted_at_source: null, signer_ip_address: null, signer_ip_source: null,
  capture_issues: ['poa_acceptance_time_missing', 'poa_signer_ip_missing'], bankid_verified: false,
  pdf_signature_validation: 'not_performed', legal_text_version: 'synthetic-v1', signed_scopes: ['facility_information_lookup'] },
  request_id: 'synthetic-request', contract_schema_version: '2026-10-09.1' })
const client = await import('../lib/ops/client/poaArchive.ts')
const listRoute = await import('../app/api/web/customer/powers-of-attorney/evidence/route.ts')
const detailRoute = await import('../app/api/web/customer/powers-of-attorney/evidence/[verificationReference]/route.ts')
const { default: ArchiveDocuments, loadPoaArchiveDocuments } = await import('../components/customer/PoaArchiveDocuments.tsx')
const { renderToStaticMarkup } = await import('react-dom/server')

function setup(t, fetcher) {
  const original = globalThis.fetch
  globalThis.fetch = fetcher; globalThis.__poaArchiveTestUser = user
  t.after(() => { globalThis.fetch = original; delete globalThis.__poaArchiveTestUser })
}
function pdfResponse(bytes = pdf, digest = createHash('sha256').update(bytes).digest('hex'), ref = reference) {
  return new Response(bytes, { headers: { 'content-type': 'application/pdf',
    'x-gridex-document-sha256': digest, 'x-gridex-verification-reference': ref } })
}
function read(path = '', value = reference) {
  return detailRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence/' + value + path),
    { params: Promise.resolve({ verificationReference: value }) })
}

test('checked-in independent contract has exact reviewed source bytes', () => {
  const bytes = readFileSync(new URL('../docs/openapi/poa-archive-v1.json', import.meta.url))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '6c3ee41aed34352958305e6436bb3b9d8e1851b98dd89a6cc91761c3b7f5a445')
})

test('real transport signs the verified subject and retries with a fresh valid assertion/JTI', async t => {
  const assertions = []
  setup(t, async (url, init) => {
    assert.equal(String(url), 'https://app.gridex.se' + listPath + '?limit=20')
    assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'manual')
    assert.equal(init.headers.get('x-gridex-auth-user-id'), user)
    const jwt = init.headers.get('x-gridex-customer-assertion'), parts = jwt.split('.')
    assert.equal(verify('RSA-SHA256', Buffer.from(parts.slice(0, 2).join('.')), keys.publicKey, Buffer.from(parts[2], 'base64url')), true)
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url')); assert.equal(claims.sub, user)
    assertions.push(claims.jti)
    if (assertions.length === 1) return Response.json({ error: { code: 'busy', message: 'Busy', retryable: true } }, { status: 503 })
    return Response.json(listing())
  })
  const result = await client.listPoaArchives({ userId: user }, { limit: 20 })
  assert.equal(result.data[0].verification_reference, reference)
  assert.equal(assertions.length, 2); assert.notEqual(assertions[0], assertions[1])
})

test('linked identity and assertion are derived from session; extra browser identity is refused', async t => {
  let calls = 0
  setup(t, async () => { calls++; return Response.json(listing()) })
  const refused = await listRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence?userId=other'))
  assert.equal(refused.status, 400); assert.equal(calls, 0)
  const allowed = await listRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence?limit=20'))
  assert.equal(allowed.status, 200); assert.equal(calls, 1)
  assert.equal((await allowed.json()).data[0].download_url, '/api/web/customer/powers-of-attorney/evidence/' + reference + '?format=pdf')
  assert.match(allowed.headers.get('cache-control'), /private.*no-store/)
})

test('no session cannot invoke OPS or retrieve PDF bytes', async t => {
  let calls = 0; setup(t, async () => { calls++; return pdfResponse() }); globalThis.__poaArchiveTestUser = null
  assert.equal((await read('?format=pdf')).status, 401)
  assert.equal((await listRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence'))).status, 401)
  assert.equal(calls, 0)
})

for (const query of ['limit=0', 'limit=101', 'limit=1&limit=2', 'cursor=' + 'a'.repeat(2049)]) {
  test('invalid pagination is refused before OPS: ' + query.slice(0, 40), async t => {
    let calls = 0; setup(t, async () => { calls++; return Response.json(listing()) })
    assert.equal((await listRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence?' + query))).status, 400)
    assert.equal(calls, 0)
  })
}

// Ops API document 2027-01-01.2 adds these three fields to each item in the list.
const newListFields = { contract_reference: 'contract_synthetic', facility_reference: null, signed_scopes: ['supplier_switch'] }
const documentedFields = JSON.parse(readFileSync(new URL('../docs/openapi/poa-archive-v1.json', import.meta.url), 'utf8'))
  .components.schemas.CustomerPoaArchiveSummary.properties
for (const [version, added] of [['2026-12-29.1', {}], ['2027-01-01.2', newListFields]]) {
  test('customer list and page work against Ops API document ' + version, async t => {
    setup(t, async () => { const x = listing(); Object.assign(x.data[0], added); return Response.json(x) })
    // Before the API sync the new fields are unknown and dropped; afterwards they are documented and kept.
    const expected = listing()
    Object.assign(expected.data[0], Object.fromEntries(Object.entries(added).filter(([key]) => Object.hasOwn(documentedFields, key))))
    assert.deepEqual(await client.listPoaArchives({ userId: user }), expected)
    const response = await listRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence'))
    assert.equal(response.status, 200)
    assert.deepEqual(Object.keys((await response.json()).data[0]).sort(), Object.keys(expected.data[0]).sort())
    const html = renderToStaticMarkup(await ArchiveDocuments({ data: loadPoaArchiveDocuments() }))
    assert.ok(html.includes('Verifikationsnummer: ' + reference)); assert.ok(!html.includes('kan inte hämtas just nu'))
  })
}

test('unknown fields at every level are dropped and never reach the customer', async t => {
  const extend = value => {
    value.storage_path = 'private/path'
    for (const row of [value.data].flat()) row.storage_path = 'private/path'
    if (value.page) value.page.storage_path = 'private/path'
    return value
  }
  setup(t, async url => Response.json(extend(new URL(url).pathname === listPath ? listing() : detail())))
  const list = await listRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence'))
  assert.equal(list.status, 200); assert.ok(!(await list.text()).includes('private/path'))
  const single = await read(); assert.equal(single.status, 200)
  const body = await single.json(); assert.ok(!JSON.stringify(body).includes('private/path'))
  assert.deepEqual(body.data.signed_scopes, ['facility_information_lookup'])
})

for (const [name, change] of [
  ['missing field', x => { delete x.data[0].consent_status }],
  ['wrong type', x => { x.data[0].consent_status = 1 }],
  ['unknown status', x => { x.data[0].archive_status = 'approved' }],
  ['bad checksum', x => { x.data[0].archived_sha256 = 'abc' }],
  ['foreign link', x => { x.data[0].download_url = 'https://other.invalid/file' }],
  ['list is not a list', x => { x.data = {} }],
  ['item is not an object', x => { x.data = [null] }],
  ['too many items', x => { x.data = Array.from({ length: 101 }, () => ({ ...x.data[0] })) }],
  ['missing page', x => { delete x.page }],
  ['bad page limit', x => { x.page.limit = 101 }],
  ['unsupported response version', x => { x.contract_schema_version = '2099-01-01.1' }],
]) {
  test('known list requirements still apply next to new fields: ' + name, async t => {
    setup(t, async () => { const x = listing(); Object.assign(x.data[0], newListFields); change(x); return Response.json(x) })
    await assert.rejects(() => client.listPoaArchives({ userId: user }), e => e.status === 502)
  })
}

test('known detail requirements still apply next to new fields', async t => {
  const invalid = detail(); invalid.data.new_field = true; invalid.data.signed_scopes = 'supplier_switch'
  setup(t, async () => Response.json(invalid))
  assert.equal((await read()).status, 502)
})

test('cursor is passed opaquely and metadata links are rewritten to the local authenticated proxy', async t => {
  setup(t, async (url) => { assert.equal(new URL(url).searchParams.get('cursor'), 'opaque:cursor-value'); return Response.json(listing()) })
  const out = await client.listPoaArchives({ userId: user }, { limit: 20, cursor: 'opaque:cursor-value' })
  assert.equal(client.poaArchiveDownloadPath(out.data[0]), '/api/web/customer/powers-of-attorney/evidence/' + reference + '?format=pdf')
  assert.equal(client.poaArchiveDownloadPath({ ...summary, verification_reference: '../escape' }), null)
})

test('JSON evidence preserves hash mismatch and missing original IP/time without fabricated assurance', async t => {
  setup(t, async (url) => { assert.equal(new URL(url).searchParams.get('sha256'), '0'.repeat(64)); return Response.json(detail()) })
  const r = await read('?sha256=' + '0'.repeat(64)), body = await r.json()
  assert.equal(r.status, 200); assert.equal(body.data.submitted_sha256_matches, false)
  assert.equal(body.data.signer_ip_address, null); assert.equal(body.data.bankid_verified, false)
  assert.equal(body.data.pdf_signature_validation, 'not_performed')
  assert.equal(body.data.download_url, '/api/web/customer/powers-of-attorney/evidence/' + reference + '?format=pdf')
})

test('PDF is verified before the response and emitted with local safe headers', async t => {
  setup(t, async () => pdfResponse())
  const r = await read('?format=pdf'); assert.equal(r.status, 200)
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), pdf)
  assert.equal(r.headers.get('x-gridex-document-sha256'), hash)
  assert.equal(r.headers.get('x-gridex-verification-reference'), reference)
  assert.match(r.headers.get('cache-control'), /private.*no-store/)
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="fullmakt-[A-Za-z0-9_.:-]+\.pdf"$/)
})

for (const mode of ['hash', 'reference', 'mime', 'oversized']) {
  test('invalid PDF fails closed: ' + mode, async t => {
    setup(t, async () => {
      const r = pdfResponse(pdf, mode === 'hash' ? '0'.repeat(64) : undefined,
        mode === 'reference' ? 'poa_some-other-reference' : reference)
      if (mode === 'mime') r.headers.set('content-type', 'text/html')
      if (mode === 'oversized') r.headers.set('content-length', String(15 * 1024 * 1024 + 1))
      return r
    })
    const r = await read('?format=pdf'); assert.equal(r.status, 502)
    assert.equal(r.headers.get('content-type').split(';')[0], 'application/json')
  })
}

test('a PDF at the 15 MiB limit is verified across upstream chunks and streamed in bounded chunks', async t => {
  const maximum = 15 * 1024 * 1024
  const at = pdf.lastIndexOf('startxref')
  const large = Buffer.concat([
    pdf.subarray(0, at), Buffer.from('%'), Buffer.alloc(maximum - pdf.length - 2, 'x'),
    Buffer.from('\n'), pdf.subarray(at),
  ])
  const headers = pdfResponse(large).headers
  setup(t, async () => new Response(new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < large.length; offset += 768 * 1024) {
        controller.enqueue(large.subarray(offset, offset + 768 * 1024))
      }
      controller.close()
    },
  }), { headers }))
  const r = await read('?format=pdf'); assert.equal(r.status, 200)
  const reader = r.body.getReader(), result = createHash('sha256'); let total = 0
  while (true) { const chunk = await reader.read(); if (chunk.done) break; assert.ok(chunk.value.length <= 64 * 1024); total += chunk.value.length; result.update(chunk.value) }
  assert.equal(total, large.length); assert.equal(result.digest('hex'), createHash('sha256').update(large).digest('hex'))
  assert.equal(r.headers.get('content-length'), null)
})

test('retry-after and upstream refusal remain visible without retrying early', async t => {
  let calls = 0
  setup(t, async () => { calls++; return Response.json({ error: { code: 'rate_limited', message: 'Vänta', retryable: true } }, { status: 429, headers: { 'retry-after': '120' } }) })
  const r = await read('?format=pdf'); assert.equal(r.status, 429); assert.equal(r.headers.get('retry-after'), '120'); assert.equal(calls, 1)
})

test('missing assertion configuration fails closed before network access', async t => {
  let calls = 0
  setup(t, async () => { calls++; return Response.json(listing()) })
  const names = ['GRIDEX_CUSTOMER_ASSERTION_PRIVATE_KEY', 'GRIDEX_CUSTOMER_ASSERTION_KEY_ID', 'GRIDEX_CUSTOMER_ASSERTION_ISSUER', 'GRIDEX_CUSTOMER_ASSERTION_AUDIENCE']
  const saved = names.map(name => process.env[name]); names.forEach(name => { delete process.env[name] })
  try {
    const r = await listRoute.GET(new Request('https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence'))
    assert.equal(r.status, 503); assert.equal(calls, 0)
  } finally { names.forEach((name, index) => { process.env[name] = saved[index] }) }
})

test('undeclared oversized PDF stream is cancelled at the hard 15 MiB bound', async t => {
  let cancelled = false, chunks = 0
  setup(t, async () => new Response(new ReadableStream({
    pull(controller) { chunks++; controller.enqueue(new Uint8Array(1024 * 1024)) },
    cancel() { cancelled = true },
  }), { headers: { 'content-type': 'application/pdf', 'x-gridex-document-sha256': hash, 'x-gridex-verification-reference': reference } }))
  const r = await read('?format=pdf'); assert.equal(r.status, 502); assert.equal(cancelled, true); assert.ok(chunks <= 17)
})

test('server-rendered documents use the local authenticated download link and bounded opaque pagination', async t => {
  setup(t, async url => {
    assert.equal(new URL(url).searchParams.get('limit'), '20')
    const value = listing(); value.page.has_more = true; value.page.next_cursor = 'opaque:next/page'
    return Response.json(value)
  })
  const html = renderToStaticMarkup(await ArchiveDocuments({ data: loadPoaArchiveDocuments() }))
  assert.ok(html.includes('Verifikationsnummer: ' + reference))
  assert.ok(html.includes('/api/web/customer/powers-of-attorney/evidence/' + reference + '?format=pdf'))
  assert.ok(html.includes('poa_cursor=opaque%3Anext%2Fpage'))
  assert.ok(!html.includes('https://app.gridex.se')); assert.ok(!html.includes('BankID'))
})

test('server-rendered documents distinguish unavailable archives from an empty list', async t => {
  setup(t, async () => { throw new Error('network unavailable') })
  const repeated = renderToStaticMarkup(await ArchiveDocuments({ data: loadPoaArchiveDocuments(['one', 'two']) }))
  assert.ok(repeated.includes('kan inte hämtas just nu')); assert.ok(!repeated.includes('Inga fullmaktsdokument'))
  globalThis.fetch = async () => { const value = listing(); value.data = []; value.page.returned = 0; return Response.json(value) }
  const empty = renderToStaticMarkup(await ArchiveDocuments({ data: loadPoaArchiveDocuments() }))
  assert.ok(empty.includes('Inga fullmaktsdokument')); assert.ok(!empty.includes('kan inte hämtas just nu'))
})

test('OPS-qualified original with permitted leading and trailing bytes remains downloadable', async t => {
  const padded = Buffer.concat([Buffer.alloc(1024, 32), pdf, Buffer.alloc(1023, 0)])
  setup(t, async () => pdfResponse(padded))
  const response = await read('?format=pdf'); assert.equal(response.status, 200)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), padded)
})

test('canonical OPS PDF structure refusal is propagated without sending a document', async t => {
  setup(t, async () => Response.json({ error: { code: 'poa_archive_unavailable', message: 'Originalet kunde inte verifieras.', retryable: false } }, { status: 409 }))
  const response = await read('?format=pdf'); assert.equal(response.status, 409)
  assert.equal((await response.json()).error.code, 'poa_archive_unavailable')
  assert.ok(response.headers.get('content-type').includes('application/json'))
})

test('archive statuses explain availability and only the archived PDF has a download link', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { default: ArchivePages } = await import('../components/customer/PoaArchivePages.tsx')
  for (const [archive_status, message, downloadable] of [
    ['missing', 'Det finns ännu inget arkiverat fullmaktsdokument.', false],
    ['incomplete_evidence', 'saknar verifieringsuppgifter', false],
    ['unavailable', 'Dokumentet kan inte hämtas just nu.', false],
    ['archived_unverified', 'PDF-filens kontrollsumma kontrolleras', true],
  ]) {
    const initialPage = {
      data: [{ power_of_attorney_reference: 'poa_fixture', verification_reference: 'fixture_ref',
        archive_status, download_url: '/api/web/customer/powers-of-attorney/evidence/fixture_ref?format=pdf' }],
      page: { has_more: false },
    }
    const html = renderToStaticMarkup(createElement(ArchivePages, { initialPage }))
    assert.ok(html.includes(message), archive_status)
    assert.equal(html.includes('Ladda ned fullmakt (PDF)'), downloadable, archive_status)
  }
})

test('aborting a PDF download stops OPS body reading after the first chunk', async t => {
  const controller = new AbortController()
  let upstreamSignal
  let pulls = 0
  let cancelled = false
  let calls = 0
  setup(t, async (_url, init) => {
    calls++
    upstreamSignal = init.signal
    const body = new ReadableStream({
      pull(stream) {
        pulls++
        if (pulls === 1) stream.enqueue(pdf.subarray(0, 32))
        else controller.abort()
      },
      cancel() { cancelled = true },
    }, { highWaterMark: 0 })
    return new Response(body, { headers: pdfResponse().headers })
  })

  const request = signal => detailRoute.GET(new Request(
    'https://gridex.synthetic.invalid/api/web/customer/powers-of-attorney/evidence/' + reference + '?format=pdf',
    { signal },
  ), { params: Promise.resolve({ verificationReference: reference }) })

  assert.equal((await request(AbortSignal.abort())).status, 499)
  assert.equal(calls, 0)
  const response = await request(controller.signal)
  assert.equal(response.status, 499)
  assert.equal(await response.text(), '')
  assert.equal(upstreamSignal.aborted, true)
  assert.equal(cancelled, true)
  assert.equal(pulls, 2)
  assert.equal(calls, 1)
})

test('archive scope belongs to the displayed contract and is never inferred from the file title', async () => {
  const x = listing()
  Object.assign(x.data[0], newListFields, { facility_reference: 'site-one', consent_status: 'revoked' })
  const html = renderToStaticMarkup(await ArchiveDocuments({ data: Promise.resolve(x) }))
  assert.match(html, /Leverantörsbyte/)
  assert.match(html, /Återkallad/)
  assert.match(html, /contract_synthetic/)
  assert.match(html, /site-one/)
  assert.doesNotMatch(html, /Inhämtning av anläggningsuppgifter/)
})

test('verified native archive page to PDF, fresh assertion, integrity headers and error paths', async t => {
  const { GET: list } = await import('../app/api/mobile/customer/archive/route.ts')
  const { GET: download } = await import('../app/api/mobile/customer/archive/[id]/route.ts')
  const { parseCustomerRows } = await import('../apps/mobile/src/customerData.ts')
  const base = 'https://mobile.example.invalid/api/mobile/customer/archive'
  const headers = {authorization:'Bearer synthetic-archive-token'}
  const params = {params:Promise.resolve({id:reference})}
  const assertions = new Set()
  process.env.GRIDEX_MOBILE_API_ENABLED = 'true'
  t.after(() => { delete process.env.GRIDEX_MOBILE_API_ENABLED })
  setup(t, async (url, init) => {
    const target = new URL(url)
    const h = new Headers(init.headers)
    assert.equal(h.get('x-gridex-customer-portal-user-id'),user)
    const assertion = h.get('x-gridex-customer-assertion')
    assert.ok(assertion && !assertions.has(assertion))
    assertions.add(assertion)
    if (target.pathname === listPath) {
      assert.equal(target.searchParams.get('cursor'), 'page+/=')
      const x = listing()
      Object.assign(x.data[0], newListFields)
      return Response.json(x)
    }
    assert.equal(target.pathname, listPath + '/' + reference)
    assert.equal(target.searchParams.get('format'), 'pdf')
    return pdfResponse()
  })
  assert.equal((await list(new Request(base))).status,401)
  assert.equal((await list(new Request(base+'?userId=unexpected',{headers}))).status,400)
  const result = await list(new Request(base+'?cursor=page%2B%2F%3D',{headers}))
  assert.equal(result.status,200)
  const body = await result.json()
  assert.doesNotMatch(JSON.stringify(body),/download_url|api\/v1|signer_ip|authorization/)
  const [entry] = parseCustomerRows('archive',body)
  assert.equal(entry.scope,'supplier_switch')
  assert.equal(entry.contractReference,'contract_synthetic')
  assert.equal(entry.digest,hash)
  const get = () => download(new Request(base+'/'+encodeURIComponent(entry.verification),{headers}),params)
  const response = await get()
  assert.equal(response.status,200)
  assert.match(response.headers.get('cache-control'), /private.*no-store/)
  assert.equal(response.headers.get('x-gridex-verification-reference'),entry.verification)
  assert.equal(response.headers.get('x-gridex-document-sha256'),entry.digest)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),pdf)
  assert.equal(assertions.size,2)
  globalThis.__poaArchiveTestUser = null
  assert.equal((await get()).status,401)
  assert.equal(assertions.size,2)
})
