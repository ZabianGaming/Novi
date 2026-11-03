import { tvFocusGap } from "./focus-viewport.ts";
export interface ProgressiveFocus {element:HTMLElement;top:number;group:string|null;retry:string|null;epoch:number}
export function captureProgressiveFocus(root:HTMLElement,epoch:number):ProgressiveFocus|null{
  const doc=root.ownerDocument,element=doc.activeElement as HTMLElement|null;
  if(!element||!root.contains(element)||doc.querySelector('dialog[open],[aria-modal="true"]'))return null;
  return {element,top:element.getBoundingClientRect().top,group:element.closest('[data-tv-region]')?.getAttribute('data-tv-region')||null,retry:element.getAttribute('data-tv-progressive-retry'),epoch};
}
/** Keep the existing focus/visual anchor; only a completed explicit retry may enter a new row. */
export function restoreProgressiveFocus(saved:ProgressiveFocus|null,root:HTMLElement,epoch:number){
  if(!saved||saved.epoch!==epoch||root.ownerDocument.querySelector('dialog[open],[aria-modal="true"]'))return;
  const doc=root.ownerDocument;let target=saved.element,replaced=false;
  if(!target.isConnected){
    if(!saved.retry||doc.activeElement!==doc.body)return;
    const group=Array.from(root.querySelectorAll<HTMLElement>('[data-tv-region]')).find(item=>item.getAttribute('data-tv-region')===saved.group);
    target=group?.querySelector<HTMLElement>('a[data-tv-key],button:not(:disabled)')||root.querySelector<HTMLElement>('[data-tv-grid="watchlist"] a[data-tv-key]')||target;
    if(!target.isConnected)return;target.focus({preventScroll:true});replaced=true;
  }else if(doc.activeElement!==target)return;
  const box=target.getBoundingClientRect(),header=doc.querySelector('header')?.getBoundingClientRect().bottom||0;
  const desired=replaced?Math.max(header+16,Math.min(saved.top,(doc.defaultView?.innerHeight||Infinity)-box.height-tvFocusGap(doc.defaultView?.innerHeight||720))):saved.top;
  const delta=box.top-desired;if(Math.abs(delta)>1)doc.defaultView?.scrollBy(0,delta);
}
