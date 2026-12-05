import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {createLocalD1} from "../services/local-d1.mjs";
import {registerAudiobookPlaybackSource,registerTorboxPlaybackSource} from "../modules/media-sources/transient-registration.ts";

test("transient providers enter the canonical item and source graph idempotently",async()=>{const root=await mkdtemp(join(tmpdir(),"novi-transient-"));const database=createLocalD1(join(root,"novi.sqlite3"));try{
  const episode=await registerTorboxPlaybackSource(database,{tvdbId:42,mediaType:"series",title:"Fixture",seasonNumber:1,episodeNumber:2,torrentId:99,fileId:3,fileName:"Fixture.S01E02.mkv"});
  await registerTorboxPlaybackSource(database,{tvdbId:42,mediaType:"series",title:"Fixture",seasonNumber:1,episodeNumber:2,torrentId:99,fileId:3,fileName:"Fixture.S01E02.mkv"});
  const chapter=await registerAudiobookPlaybackSource(database,{bookId:"OL123W",title:"Book",assetId:"asset_123",fileName:"01.m4b",chapterIndex:0,chapterTitle:"Chapter 1",durationSeconds:120});
  assert.equal((await database.prepare("SELECT count(*) AS count FROM media_sources").first()).count,2);
  assert.equal((await database.prepare("SELECT provider_key AS providerKey FROM media_sources WHERE item_id=?").bind(episode).first()).providerKey,"99:3");
  assert.equal((await database.prepare("SELECT container FROM media_sources WHERE item_id=?").bind(chapter).first()).container,"m4a");
}finally{database.close();await rm(root,{recursive:true,force:true})}});
