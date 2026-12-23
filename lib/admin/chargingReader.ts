// Only call from the server. No reader credential belongs in client code.
export async function chargingReport(resource:'gridex_portal_events_v1', body:Record<string,unknown>) {
  const reader = process.env.GRIDEX_CHARGING_READER
  const key = process.env.GRIDEX_CHARGING_PUBLISHABLE_KEY
  const host = process.env.GRIDEX_CHARGING_AUTH_URL
  const local = !process.env.VERCEL && process.env.GRIDEX_LOCAL_INTEGRATION==='true' && /^https:\/\/127\.0\.0\.1:\d{4,5}$/.test(host??'')
  if (!reader || !key || !host || !(local || /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(host))) return null
  try {
    const result = await fetch(host+'/rest/v1/rpc/'+resource,{
      method:'POST', cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{apikey:key,'x-gridex-reader':reader,'content-type':'application/json'},
      body:JSON.stringify(body),
    })
    return result.ok ? await result.json() : null
  } catch { return null }
}
