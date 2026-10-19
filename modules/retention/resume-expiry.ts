import {catalogConnection} from "../media-items/cloud-catalog.ts";
/** Internal bounded call. R23 maintenance schedules one call; no automatic retry. */
export async function runResumeExpiry(limit=100){
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new TypeError("Invalid resume expiry limit.");
 if(process.env.NOVI_RESUME_EXPIRY_ENABLED!=="true")return {state:"disabled",expired:0};
 const {client}=catalogConnection();const {data,error}=await client.rpc("novi_expire_resume_positions",{p_limit:limit}).abortSignal(AbortSignal.timeout(20000));
 if(error||!data||!["disabled","busy","complete"].includes(data.state)||!Number.isSafeInteger(data.expired)||data.expired<0||data.expired>limit||data.state!=="complete"&&data.expired!==0)throw new Error("Resume expiry is unavailable; no successful batch was confirmed.");
 return data as {state:"disabled"|"busy"|"complete";expired:number};
}
