import { remoteKey } from "./navigation.ts";

/** Keep the form reachable even after result focus has scrolled it above the header. */
export function installSearchKeys(root:HTMLElement) {
  let last:HTMLElement|null=null;
  const cards=()=>Array.from(root.querySelectorAll<HTMLElement>('[data-tv-grid="search"] a[data-tv-key]'));
  const focus=(target:HTMLElement)=>{target.focus({preventScroll:true});target.scrollIntoView({block:"center",inline:"nearest"});};
  const track=(event:FocusEvent)=>{const card=(event.target as HTMLElement)?.closest<HTMLElement>('[data-tv-grid="search"] a[data-tv-key]');if(card)last=card;};
  const key=(event:KeyboardEvent)=>{
    if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey)return;
    const active=root.ownerDocument.activeElement as HTMLElement|null;if(!active||!root.contains(active))return;
    const direction=remoteKey(event.key,event.keyCode),items=cards();if(!items.length)return;
    if(direction==="ArrowUp"&&active.closest('[data-tv-grid="search"]')&&Math.abs(active.getBoundingClientRect().top-items[0].getBoundingClientRect().top)<4){
      const submit=root.querySelector<HTMLElement>('button[type="submit"]');if(submit){event.preventDefault();focus(submit);}
    }else if(direction==="ArrowDown"&&active.closest('form')){
      event.preventDefault();focus(last&&root.contains(last)?last:items[0]);
    }
  };
  root.addEventListener('focusin',track);root.addEventListener('keydown',key);
  return ()=>{root.removeEventListener('focusin',track);root.removeEventListener('keydown',key);};
}
