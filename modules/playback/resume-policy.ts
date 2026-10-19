import { checked, clientFor } from "../accounts/personal-data-cloud";
export type ResumePreference = { mode:"never";days:null;expiryEnabled:boolean } | {mode:"days";days:number;expiryEnabled:boolean};
export function validResumePreference(value:unknown): value is {mode:"never"|"days";days:number|null} {
  if(!value||typeof value!=="object")return false;const item=value as Record<string,unknown>;
  return item.mode==="never" ? item.days===null : item.mode==="days"&&typeof item.days==="number"&&Number.isSafeInteger(item.days)&&item.days>=1&&item.days<=3650;
}
export async function readResumePreference(userId:string):Promise<ResumePreference> {const client=await clientFor(userId);const value=checked(await client.rpc("novi_resume_preferences"));if(!validResumePreference(value))throw new Error("Invalid resume policy response");return value as ResumePreference;}
export async function saveResumePreference(userId:string,value:{mode:"never"|"days";days:number|null}) {const client=await clientFor(userId);return checked(await client.rpc("novi_save_resume_preferences",{p_mode:value.mode,p_days:value.days}));}
export async function readResumeStates(userId:string,keys:string[]) {const client=await clientFor(userId);return checked(await client.rpc("novi_resume_states",{p_keys:keys}));}
export async function readResumeFences(userId:string) {const client=await clientFor(userId);return checked(await client.rpc("novi_resume_fences"))||[];}
