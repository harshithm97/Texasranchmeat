/* Texas Ranch Meat — quiet motion layer and non-blocking shopping interactions */
const reduceMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const body=document.body;
if(!reduceMotion){
 body.classList.add("motion-ready");
 const revealTargets=[".trust-strip > div",".product-card",".ranch-journey",".ranch-story",".delivery-band"];
 revealTargets.forEach(selector=>document.querySelectorAll(selector).forEach((el,index)=>{el.classList.add("reveal-on-scroll");el.style.setProperty("--reveal-delay",Math.min(index%4,3)*75+"ms");}));
 if("IntersectionObserver" in window){const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("is-revealed");observer.unobserve(entry.target);}}),{threshold:.12,rootMargin:"0px 0px -45px 0px"});document.querySelectorAll(".reveal-on-scroll").forEach(el=>observer.observe(el));}
}
const progress=document.createElement("div");progress.className="reading-progress";progress.setAttribute("aria-hidden","true");document.body.append(progress);
let scheduled=false;const updateScroll=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;const max=document.documentElement.scrollHeight-innerHeight;progress.style.transform="scaleX("+(max>0?scrollY/max:0)+")";const header=document.querySelector(".ranch-header");if(header)header.classList.toggle("is-scrolled",scrollY>12);});};
addEventListener("scroll",updateScroll,{passive:true});addEventListener("resize",updateScroll);updateScroll();
if(!reduceMotion){requestAnimationFrame(()=>body.classList.add("page-entered"));}
// Short fade for real page navigation; hash navigation remains native and smooth.
document.addEventListener("click",event=>{const link=event.target.closest("a[href]");if(!link||reduceMotion||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||link.target||link.hasAttribute("download"))return;const url=new URL(link.href,location.href);if(url.origin!==location.origin||url.pathname===location.pathname&&url.search===location.search||url.hash)return;event.preventDefault();body.classList.add("page-leaving");setTimeout(()=>location.assign(url.href),150);});
