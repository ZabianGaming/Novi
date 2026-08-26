import assert from "node:assert/strict";
import {test} from "node:test";
import {TorBoxClient} from "../modules/torbox/client.ts";

test("TorBox discovery covers the full account window and normalizes serialized IDs",async()=>{const previous=process.env.TORBOX_API_KEY;process.env.TORBOX_API_KEY="fixture-key";const urls=[];const fetcher=async(input)=>{urls.push(String(input));return Response.json({success:true,data:[{id:"84410301",name:"Elio.2025.1080p.WEB-DL",download_state:"cached",download_finished:true,files:[{id:"0",short_name:"Elio.2025.mp4",mimetype:"video/mp4"}]}]})};try{const downloads=await new TorBoxClient(fetcher).listDownloads();assert.match(urls[0],/limit=1000&offset=0/);assert.equal(downloads[0].id,84410301);assert.equal(downloads[0].files[0].id,0);assert.equal(downloads[0].ready,true)}finally{if(previous===undefined)delete process.env.TORBOX_API_KEY;else process.env.TORBOX_API_KEY=previous}});
