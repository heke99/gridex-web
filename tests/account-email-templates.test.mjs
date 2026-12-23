import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

for (const [file, type, destinations] of [
  ['confirmation', 'email', ['/login?status=verified&next=%2Fmina-sidor']],
  ['recovery', 'recovery', ['/login/reset-password?next=%2Fmina-sidor','/login/reset-password?next=%2Fadmin']],
]) {
  test(file + ' carries the single-use token and keeps the nested portal destination', async () => {
    const html = await readFile(new URL('../supabase/templates/' + file + '.html', import.meta.url), 'utf8')
    assert.match(html, /<html lang="sv">/)
    const links = Array.from(html.matchAll(/href="([^"]+)"/g))
    assert.equal(links.length, 1)
    for (const next of destinations) {
      const redirect = 'https://web.example.test/auth/confirm?next=' + encodeURIComponent(next)
      const link = new URL(links[0][1].replace('{{ .RedirectTo }}', redirect)
        .replace('{{ .TokenHash }}', 'test-only').replaceAll('&amp;', '&'))
      assert.equal(link.origin, 'https://web.example.test')
      assert.equal(link.pathname, '/auth/confirm')
      assert.deepEqual([...link.searchParams], [['next', next],['token_hash','test-only'],['type',type]])
    }
  })
}
