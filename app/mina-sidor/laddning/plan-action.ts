'use server'
import {getPortalSession} from '@/lib/customerPortal/service'
import {planFor} from '@/lib/charging/plan'
export async function requestPlan(input:unknown){
 const {user}=await getPortalSession()
 if(!user.email_confirmed_at||user.is_anonymous)throw Error('Logga in igen')
 return planFor(user.id,input)
}
