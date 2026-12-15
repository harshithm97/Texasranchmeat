/* Texas Ranch Meat — quiet motion layer and non-blocking shopping interactions */
const reduceMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const body=document.body;
const revealTargets=[".trust-strip > div",".product-card",".ranch-journey",".ranch-story",".delivery-band"];
let revealObserver=null;
function revealWithin(root=document){
 if(reduceMotion)return;
 const nodes=[];
 revealTargets.forEach(selector=>{if(root.matches?.(selector))nodes.push(root);root.querySelectorAll?.(selector).forEach(node=>nodes.push(node));});
 nodes.forEach((el,index)=>{if(el.classList.contains("reveal-on-scroll"))return;el.classList.add("reveal-on-scroll");el.style.setProperty("--reveal-delay",Math.min(index%4,3)*75+"ms");if(revealObserver)revealObserver.observe(el);});
}
if(!reduceMotion){
 body.classList.add("motion-ready");
 if("IntersectionObserver" in window){revealObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-revealed");revealObserver.unobserve(entry.target);}}),{threshold:.12,rootMargin:"0px 0px -45px 0px"});}
 revealWithin();
 const grid=document.getElementById("publicProductGrid");
 if(grid&&"MutationObserver" in window)new MutationObserver(()=>revealWithin(grid)).observe(grid,{childList:true,subtree:true});
}
const progress=document.createElement("div");progress.className="reading-progress";progress.setAttribute("aria-hidden","true");document.body.append(progress);
let scheduled=false;const updateScroll=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;const max=document.documentElement.scrollHeight-innerHeight;progress.style.transform="scaleX("+(max>0?scrollY/max:0)+")";const header=document.querySelector(".ranch-header");if(header)header.classList.toggle("is-scrolled",scrollY>12);});};
addEventListener("scroll",updateScroll,{passive:true});addEventListener("resize",updateScroll);updateScroll();
if(!reduceMotion)requestAnimationFrame(()=>body.classList.add("page-entered"));
document.addEventListener("click",event=>{const link=event.target.closest("a[href]");if(!link||reduceMotion||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||link.target||link.hasAttribute("download"))return;const url=new URL(link.href,location.href);if(url.origin!==location.origin||(url.pathname===location.pathname&&url.search===location.search)||url.hash)return;event.preventDefault();body.classList.add("page-leaving");setTimeout(()=>location.assign(url.href),150);});
