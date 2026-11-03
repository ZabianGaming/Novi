/** Reserve about half an episode row below focused content, outside player/dialogs. */
export function tvFocusGap(height:number){return Math.max(120,Math.min(190,height*.18));}
export function ensureTvFocusVisible(element:HTMLElement,view:Window,doc:Document=element.ownerDocument){
  if(element.closest('dialog[open],[aria-modal="true"],[data-tv-player],header'))return;
  const header=doc.querySelector('header')?.getBoundingClientRect().bottom||0,top=header+16;
  const hero=element.closest('[data-tv-hero]');
  if(hero&&element.getBoundingClientRect().bottom-hero.getBoundingClientRect().top<view.innerHeight-header-36)view.scrollBy(0,hero.getBoundingClientRect().top-header-20);
  const box=element.getBoundingClientRect(),bottom=view.innerHeight-tvFocusGap(view.innerHeight);
  if(box.top<top)view.scrollBy(0,box.top-top);
  else if(box.bottom>bottom)view.scrollBy(0,Math.min(box.bottom-bottom,box.top-top));
}
