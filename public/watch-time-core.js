// Immutable, account-owned measured intervals. No media positions leave the player.
const PREFIX = "novi:watch-time-outbox:v1:";
const running = new Map();
let timer;
export function pendingWatchTime(owner) {
  const entries=[];
  for(let i=0;i<localStorage.length;i++) {
    const key=localStorage.key(i); if(!key?.startsWith(`${PREFIX}${owner}:`)) continue;
    try { const value=localStorage.getItem(key), item=JSON.parse(value); if(item?.viewing?.origin==="playback" && typeof item.streamId==="string" && Number.isSafeInteger(item.sequence) && item.sequence>0
      && Number.isFinite(Date.parse(item.startedAt)) && Date.parse(item.endedAt)>Date.parse(item.startedAt) && Date.parse(item.endedAt)-Date.parse(item.startedAt)<=15000) entries.push({key,value,item}); } catch { /* Leave unreadable data untouched. */ }
  }
  return entries;
}
export function queueWatchTime(owner,item) {
  try {
    const key=`${PREFIX}${owner}:${item.streamId}:${item.sequence}`;
    // Sealed contributions never change; retries have exactly the same UTC endpoints.
    if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(item));
    clearTimeout(timer); timer=setTimeout(()=>void flushWatchTime(owner),300);
  } catch { /* Device storage must not interrupt playback. */ }
}
export function flushWatchTime(owner) {
  if(!owner) return Promise.resolve(false);
  if(running.has(owner)) return running.get(owner);
  const work=(async()=>{
    let snapshot; try { snapshot=pendingWatchTime(owner); } catch { return false; }
    for(let offset=0;offset<snapshot.length;offset+=10) {
      const entries=snapshot.slice(offset,offset+10);
      try {
        const response=await fetch("/api/v1/watch-time",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({expectedUserId:owner,items:entries.map(entry=>entry.item)}),keepalive:true,signal:AbortSignal.timeout(10000)});
        if(!response.ok) return false;
        for(const entry of entries) if(localStorage.getItem(entry.key)===entry.value) localStorage.removeItem(entry.key);
      } catch { return false; }
    }
    return true;
  })().finally(()=>running.delete(owner));
  running.set(owner,work); return work;
}

// Native timeupdate confirms forward movement, but performance.now is the clock.
// Missing >2.5s, implausible jumps and clock discontinuities are never extrapolated.
export function attachWatchMeasurement(media,record,clock={mono:()=>performance.now(),wall:()=>Date.now()}) {
  let anchor=null, segment=null, intended=false;
  const seal=()=>{ if(segment && segment.end>segment.start) record(new Date(segment.start).toISOString(),new Date(segment.end).toISOString()); segment=null; };
  const point=()=>{const wall=clock.wall();return {mono:clock.mono(),wall,stamp:wall,position:media.currentTime,rate:media.playbackRate || 1};};
  const begin=()=>{ seal(); intended=!media.paused&&!media.seeking;anchor=intended&&media.readyState>=3?point():null; };
  const interrupt=()=>{seal();anchor=null;};
  const stop=()=>{interrupt();intended=false;};
  const update=()=>{
    if(!anchor) { if(intended&&!media.paused&&!media.seeking&&media.readyState>=3) anchor=point();return; }
    const next=point(), elapsed=next.mono-anchor.mono, movement=next.position-anchor.position;
    const expected=elapsed/1000*anchor.rate;
    const valid=!media.paused&&!media.seeking&&media.readyState>=3 && elapsed>0&&elapsed<=2500 && movement>0
      && next.rate===anchor.rate && Math.abs(movement-expected)<=Math.max(.15,expected*.2) && Math.abs((next.wall-anchor.wall)-elapsed)<=250;
    if(valid) {
      // Carry the monotonic UTC mapping through segment boundaries. Rounding
      // Date.now at each sample would create artificial millisecond gaps and
      // prevent PostgreSQL from compacting otherwise continuous playback.
      const end=anchor.stamp+elapsed;next.stamp=end;
      if(!segment) segment={start:anchor.stamp,end}; else segment.end=end;
      if(segment.end-segment.start>=10000) seal();
    } else seal();
    // A long suspended interval starts a new observation, never backfills the gap.
    anchor=!media.paused&&!media.seeking&&media.readyState>=3?next:null;
  };
  const events={playing:begin,timeupdate:update,pause:stop,waiting:interrupt,stalled:interrupt,seeking:interrupt,seeked:begin,ratechange:begin,ended:stop,emptied:stop,error:stop};
  for(const [name,listener] of Object.entries(events)) media.addEventListener(name,listener);
  window.addEventListener("pagehide",stop); document.addEventListener("visibilitychange",seal);
  return {start:begin,dispose(){for(const [name,listener] of Object.entries(events)) media.removeEventListener(name,listener); window.removeEventListener("pagehide",stop);document.removeEventListener("visibilitychange",seal);stop();}};
}
