import {clientFor, checked} from '../accounts/personal-data-cloud';
import type {ListeningProgress} from './store';
export async function listCloudListeningProgress(userId:string, bookId?:string|null):Promise<ListeningProgress[]> {
 const client=await clientFor(userId);let query=client.from('novi_audiobook_progress').select('record').eq('user_id',userId).order('updated_at',{ascending:false}).limit(200);
 if(bookId)query=query.eq('book_id',bookId.toUpperCase());
 return (checked(await query)||[]).map(row=>({...row.record,assetId:null} as ListeningProgress));
}
export async function saveCloudListeningProgress(userId:string,item:ListeningProgress){
 const client=await clientFor(userId);const record:Partial<ListeningProgress>={...item};delete record.assetId;
 checked(await client.rpc('novi_save_listening_progress',{p_record:record}));return item;
}
export async function listCloudFollows(userId:string){const client=await clientFor(userId);return (checked(await client.from('novi_audiobook_follows').select('author_id,author_name,followed_at').eq('user_id',userId).order('followed_at',{ascending:false}))||[]).map(row=>({authorId:row.author_id,authorName:row.author_name,followedAt:row.followed_at}));}
export async function setCloudFollow(userId:string,authorId:string,authorName:string,followed:boolean){const client=await clientFor(userId);if(followed)checked(await client.from('novi_audiobook_follows').upsert({user_id:userId,author_id:authorId,author_name:authorName},{onConflict:'user_id,author_id'}));else checked(await client.from('novi_audiobook_follows').delete().eq('user_id',userId).eq('author_id',authorId));}
export async function listCloudBookmarks(userId:string,bookId:string){const client=await clientFor(userId);return (checked(await client.from('novi_audiobook_bookmarks').select('id,chapter_index,position_seconds,note,created_at').eq('user_id',userId).eq('book_id',bookId).order('chapter_index').order('position_seconds'))||[]).map(row=>({id:row.id,chapterIndex:row.chapter_index,positionSeconds:row.position_seconds,note:row.note,createdAt:row.created_at}));}
export async function addCloudBookmark(userId:string,bookId:string,chapterIndex:number,positionSeconds:number,note:string){const client=await clientFor(userId);const id=crypto.randomUUID();checked(await client.from('novi_audiobook_bookmarks').insert({id,user_id:userId,book_id:bookId,chapter_index:chapterIndex,position_seconds:positionSeconds,note:note.slice(0,500)}));return id;}
