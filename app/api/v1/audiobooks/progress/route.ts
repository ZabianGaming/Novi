import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listProgress, saveProgress } from "@/modules/audiobooks/store";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import {readResumeFences} from "@/modules/playback/resume-policy";
import { problemFor, readJson, json } from "@/modules/http/problem";
const problem = problemFor("Listening progress error");

async function fences(userId:string){return getSupabaseAuthConfiguration().testMode?undefined:await readResumeFences(userId);}

export async function GET(request: Request) { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to load listening progress."); const parameters = new URL(request.url).searchParams; if(parameters.has("expectedUserId") && parameters.get("expectedUserId")!==user.id) return problem(409,"account_changed","The signed-in account changed."); const bookId = parameters.get("bookId"); if(bookId && !/^OL\d+W$/i.test(bookId)) return problem(400,"invalid_book_id","A valid book ID is required."); try { const items=await listProgress(user.id, bookId?.toUpperCase());return json({ userId:user.id, items,resumeStates:await fences(user.id) }); } catch(error) { return personalDataProblem(error,"Listening progress error"); } }
export async function PUT(request: Request) { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to save listening progress."); const value = await readJson(request, () => problem(400, "invalid_progress", "A progress record is required.")); if (value instanceof Response) return value; if(value && typeof value==="object" && "expectedUserId" in value && value.expectedUserId!==user.id) return problem(409,"account_changed","The signed-in account changed. Keep progress for its original account."); try { return json({ item: await saveProgress(user.id, value),resumeStates:await fences(user.id) }); } catch (error) { return personalDataProblem(error,"Listening progress error"); } }
