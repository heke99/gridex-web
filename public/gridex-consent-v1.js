(async () => {
  const byId = id => document.getElementById(id)
  const {auth, publicKey} = document.querySelector('main').dataset
  const values = new URLSearchParams(location.hash.slice(1)).getAll('attempt')
  history.replaceState(null, '', location.pathname)
  if (values.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(values[0])) return
  const attempt = values[0]
  let token, factor, account
  let expired = false
  const info = byId('info'), message = byId('message')
  function view(id, text) {
    for (const step of ['login','mfa','consent']) byId(step).hidden = step !== id
    info.textContent = text
  }
  async function request(url, body, bearer) {
    const headers = {'Content-Type':'application/json'}
    if (url.startsWith(auth+'/auth/v1/')) headers.apikey = publicKey
    if (bearer) headers.Authorization = 'Bearer '+bearer
    const response = await fetch(url,{method:'POST',headers,body:JSON.stringify(body),
      redirect:'error',cache:'no-store',credentials:url.startsWith('/')?'same-origin':'omit',signal:AbortSignal.timeout(15000)})
    if (!response.ok) throw new Error(String(response.status))
    return response.json()
  }
  function stop(text) {
    expired = true
    view('', text)
    byId('login').reset()
    byId('mfa').reset()
    message.textContent = ''
    token = undefined
  }
  function listen(id, action, error) {
    const element = byId(id)
    const button = element.querySelector('button') || element
    element.addEventListener(id === 'approve' ? 'click' : 'submit', async event => {
      event.preventDefault()
      if (expired || button.disabled) return
      button.disabled = true
      message.textContent = ''
      try { await action() }
      catch (e) {
        if (expired) return
        if (id==='approve' && e.message==='403') stop('Laddkontot saknar behörighet. Kontrollera att din åtkomst till laddning har godkänts eller kontakta kundservice.')
        else if (id==='approve' && ['401','409'].includes(e.message)) stop('Försöket gäller inte längre. Starta en ny koppling på Mina sidor.')
        else message.textContent = e.message==='429' ? 'För många försök. Vänta en stund.' : error
      } finally { button.disabled = false }
    })
  }
  const ask = () => view('consent','Vill du koppla laddkontot '+account+' till ditt inloggade Gridex-konto?')
  const identity = result => {
    if (!result.access_token || !result.user?.email_confirmed_at || result.user.is_anonymous || !result.user.email) throw new Error()
    token = result.access_token
    account = result.user.email
  }
  listen('login',async () => {
    const password = byId('password').value
    byId('password').value = ''
    const result = await request(auth+'/auth/v1/token?grant_type=password',{email:byId('email').value.trim(),password})
    if (expired) return
    identity(result)
    const factors = (result.user.factors || []).filter(f => f.status==='verified')
    if (!factors.length) return ask()
    factor = factors.find(f => f.factor_type==='totp')?.id
    if (!factor) return stop('Laddkontot kräver en annan verifieringsmetod. Kontakta kundservice.')
    view('mfa','Verifiera inloggningen på laddkontot.')
    byId('otp').focus()
  },'Inloggningen misslyckades. Kontrollera laddkontots e-postadress och lösenord.')
  listen('mfa',async () => {
    const url = auth+'/auth/v1/factors/'+encodeURIComponent(factor)
    const code = byId('otp').value
    byId('otp').value = ''
    const challenge = await request(url+'/challenge',{},token)
    const result = await request(url+'/verify',{challenge_id:challenge.id,code},token)
    if (expired) return
    identity(result)
    ask()
  },'Koden kunde inte verifieras. Försök med en ny kod.')
  listen('approve',async () => {
    const result = await request('/api/charging/link/approve',{attempt},token)
    if (expired) return
    if (!/^[A-Za-z0-9_-]{43}$/.test(result.code)) throw new Error()
    stop('Slutför kopplingen …')
    location.replace('/api/charging/link/return#code='+result.code)
  },'Kopplingen kunde inte slutföras. Försök igen från Mina sidor.')
  byId('back').addEventListener('click',()=>stop('Avbruten'))
  window.addEventListener('pagehide',()=>stop('Starta om kopplingen från Mina sidor.'))
  setTimeout(()=>stop('Tiden har gått ut. Starta om kopplingen från Mina sidor.'),600000)
  view('login','Logga in med uppgifterna för ditt laddkonto. I nästa steg väljer du om du vill koppla kontona.')
})()
