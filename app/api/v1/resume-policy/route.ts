import { getNoviUser } from "@/modules/accounts/supabase-server";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { readResumePreference,readResumeStates,saveResumePreference,validResumePreference } from "@/modules/playback/resume-policy";
import { NO_STORE } from "@/modules/http/problem";
const headers = NO_STORE;
const problem=(status:number,detail:string)=>Response.json({status,detail},{status,headers});
export async function GET(request:Request){const user=await getNoviUser();if(!user)return problem(401,"Sign in to load resume preferences.");if(new URL(request.url).searchParams.get("expectedUserId")!==user.id)return problem(409,"The signed-in account changed.");try{return Response.json({userId:user.id,...await readResumePreference(user.id)},{headers});}catch(error){return personalDataProblem(error,"Resume preference error");}}
async function write(request:Request,state:boolean){const user=await getNoviUser();if(!user)return problem(401,"Sign in to save resume preferences.");let parsed:unknown;try{parsed=await request.json();}catch{return problem(400,"A valid request is required.");}if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return problem(400,"A valid request is required.");const body=parsed as Record<string,unknown>;if(body.expectedUserId!==user.id)return problem(409,"The signed-in account changed.");
 try{if(state){if(Object.keys(body).length!==2||!Array.isArray(body.keys)||body.keys.length>100||!body.keys.every((key:unknown)=>typeof key==="string"&&key.length<=100&&/^(movie:\d+|series:\d+:s\d+:e\d+|book:OL\d+W)$/.test(key)))return problem(400,"Use at most 100 valid title keys.");return Response.json({userId:user.id,states:await readResumeStates(user.id,body.keys)},{headers});}
 if(Object.keys(body).length!==3||!validResumePreference(body))return problem(400,"Choose Never or a whole number of days from 1 to 3650.");return Response.json({userId:user.id,...await saveResumePreference(user.id,body)},{headers});}catch(error){return personalDataProblem(error,"Resume preference error");}}
export async function PUT(request:Request){return write(request,false);}
export async function POST(request:Request){return write(request,true);}
