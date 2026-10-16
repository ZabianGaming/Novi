// Maintainer-only: resolve curated title/year pairs to verified TVDB references.
// Run with node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/refresh-starter-playlists.mjs
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const groups=JSON.parse(await readFile(new URL('./starter-playlist-titles.json',import.meta.url),'utf8'));
const reuse=process.argv.includes('--only-new');
const existing=JSON.parse(await readFile(new URL('../modules/playlists/starter-collections.json',import.meta.url),'utf8'));
const cached=reuse ? JSON.parse(await readFile('.novi/starter-resolution-cache.json','utf8').catch(()=>'{}')) : {};
if (reuse) for (const group of existing) for (const item of group.items) cached[`${item.title}|${item.year}`]=item;
const key=process.env.TVDB_API_KEY;
if (!key) throw new Error('TVDB_API_KEY is required.');
const login=await fetch('https://api4.thetvdb.com/v4/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({apikey:key,...(process.env.TVDB_SUBSCRIBER_PIN?{pin:process.env.TVDB_SUBSCRIBER_PIN}:{})})});
const token=(await login.json()).data?.token;
if (!login.ok || !token) throw new Error('TVDB authentication failed.');
const normalize=s=>s.normalize('NFKD').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]/g,'');
const report=[]; const failures=[];
for (const group of groups) {
  group.items=[];
  for (const [title,year,alias] of group.titles) {
    const cacheKey=`${title}|${year}`;
    if (reuse && cached[cacheKey]) {group.items.push(cached[cacheKey]);continue;}
    const matches=row=>row.type==='movie' && Math.abs(Number(row.year)-year)<=1 && [row.name,row.translations?.eng,...(row.aliases||[])].filter(Boolean).some(name=>[title,alias].filter(Boolean).some(wanted=>normalize(name)===normalize(wanted)));
    const response=await fetch(`https://api4.thetvdb.com/v4/search?${new URLSearchParams({query:alias||title,type:'movie',language:'eng',limit:'30'})}`,{headers:{authorization:`Bearer ${token}`}});
    if (!response.ok) throw new Error(`TVDB search failed (${response.status})`);
    let rows=(await response.json()).data||[];
    if (!rows.some(matches)) {
      const shorter=(alias||title).split(/\s+/).filter(word=>!['and','the','of','-'].includes(word.toLowerCase())).slice(-3).join(' ');
      const fallback=await fetch(`https://api4.thetvdb.com/v4/search?${new URLSearchParams({query:shorter,type:'movie',language:'eng',limit:'60'})}`,{headers:{authorization:`Bearer ${token}`}});
      if (!fallback.ok) throw new Error(`TVDB fallback failed (${fallback.status})`);
      rows=[...rows,...((await fallback.json()).data||[])];
    }
    const candidates=rows.filter(row=>row.type==='movie' && Math.abs(Number(row.year)-year)<=1);
    const exact=candidates.find(matches);
    if (!exact) { failures.push({title,year,candidates:candidates.map(row=>({id:row.tvdb_id,name:row.name,year:row.year}))}); continue; }
    const mediaId=String(Number(exact.tvdb_id)); if (!/^\d+$/.test(mediaId)) throw new Error(`Bad TVDB ID for ${title}`);
    const image=exact.image_url||exact.thumbnail||exact.image;
    const item={mediaType:'movie',mediaId,title,year:String(year),imageUrl:typeof image==='string' && image.startsWith('https://')?image:null};
    group.items.push(item);cached[cacheKey]=item;
    report.push({title,year,tvdbTitle:exact.name,tvdbYear:exact.year,mediaId});
  }
  console.log(`${group.name}: ${group.items.length}/${group.titles.length}`);
  await mkdir('.novi',{recursive:true});await writeFile('.novi/starter-resolution-cache.json',JSON.stringify(cached));
}
await mkdir('.novi',{recursive:true});
await writeFile('.novi/starter-match-report.json',JSON.stringify({report,failures},null,2));
if (failures.length) throw new Error(`${failures.length} titles need explicit alias review; see .novi/starter-match-report.json. Existing collections were not replaced.`);
await writeFile(new URL('../modules/playlists/starter-collections.json',import.meta.url),JSON.stringify(groups.map(row=>({id:row.id,name:row.name,description:row.description,items:row.items})),null,2)+'\n');
