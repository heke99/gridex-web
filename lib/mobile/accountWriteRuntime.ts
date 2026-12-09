import { withMobileFeature } from './configRuntime';
import {accountWriteHandler,type AccountWriteKind} from './accountWrites';
import {authenticateMobile,mobileIdentity} from './customerRuntime';
import {markOpsCustomerNotificationsRead} from '@/lib/ops/client';
import { submitCustomerProfileChange } from '@/lib/customerPortal/profileChange';
import { isLocalCustomerMessage, readLocalCustomerMessage } from '@/lib/customerPortal/customerMessages';
export function accountMutation(kind:AccountWriteKind){return withMobileFeature(kind === 'phone' ? 'profile' : 'inbox', accountWriteHandler({
 enabled:()=>process.env.GRIDEX_MOBILE_API_ENABLED==='true',authenticate:authenticateMobile,
 submit:async(subject,token,input,key)=>{
  if ('reference' in input && isLocalCustomerMessage(input.reference)) {
   return {accepted:true,reference:input.reference,readAt:await readLocalCustomerMessage(subject,input.reference)};
  }
  const identity=await mobileIdentity(subject,token);
  if('phone'in input){
   const {result,projectionPending}=await submitCustomerProfileChange({identity,idempotencyKey:key,profile:{phone:input.phone},metadata:{source:'gridex_mobile'}});
   if(result.status!=='accepted'||result.data?.profile_updated!==true)throw Error('Update not confirmed');
   return {accepted:true,...(projectionPending && {projectionPending:true})};
  }
  const {readAt}=await markOpsCustomerNotificationsRead(identity,{notificationIds:[input.reference],operationId:key});
  return {accepted:true,reference:input.reference,readAt};
 }
},kind));}
