// Maintainer-only: select real member-title wallpapers using the title page rules.
// Run with node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/refresh-playlist-banners.mjs
import {readFile,writeFile} from 'node:fs/promises';
import {selectBackdrop} from '../modules/tvdb/backdrop.ts';
if(!process.env.TVDB_API_KEY)throw new Error('TVDB_API_KEY is required.');
const collections=JSON.parse(await readFile(new URL('../modules/playlists/starter-collections.json',import.meta.url),'utf8'));
const response=await fetch('https://api4.thetvdb.com/v4/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({apikey:process.env.TVDB_API_KEY,...(process.env.TVDB_SUBSCRIBER_PIN?{pin:process.env.TVDB_SUBSCRIBER_PIN}:{})})});
const token=(await response.json()).data?.token;if(!response.ok||!token)throw new Error('TVDB authentication failed.');
async function get(path){const response=await fetch('https://api4.thetvdb.com/v4/'+path,{headers:{authorization:`Bearer ${token}`}});if(!response.ok)throw new Error(`TVDB request failed (${response.status}).`);return (await response.json()).data;}
const types=await get('artwork/types');const cache=new Map();const banners={};
for(const collection of collections){
 for(const item of collection.items){
  const key=`${item.mediaType}:${item.mediaId}`;
  if(!cache.has(key)){const record=await get(`${item.mediaType==='movie'?'movies':'series'}/${item.mediaId}/extended`);cache.set(key,selectBackdrop(record.artworks||[],types,item.mediaType));}
  const art=cache.get(key);if(!art)continue;
  const url=new URL(art.image,'https://artworks.thetvdb.com/');if(url.protocol!=='https:')throw new Error('Artwork must use HTTPS.');
  banners[collection.id]={imageUrl:url.href,mediaType:item.mediaType,mediaId:item.mediaId,width:art.width,height:art.height};break;
 }
 if(!banners[collection.id])throw new Error(`No member-title wallpaper found for ${collection.name}; existing manifest was not replaced.`);
 console.log(`${collection.name}: ${banners[collection.id].mediaType}/${banners[collection.id].mediaId}`);
}
await writeFile(new URL('../modules/playlists/starter-banners.json',import.meta.url),JSON.stringify(banners,null,2)+'\n');
