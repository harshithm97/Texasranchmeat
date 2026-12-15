const scene=document.getElementById("ranchLandscape");
const section=document.getElementById("ranchJourney");
const progress=document.getElementById("journeyProgress");
if(scene&&section){
 const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 let queued=false;
 const update=()=>{
  queued=false;
  const rect=section.getBoundingClientRect();
  const travel=Math.max(1,rect.height+window.innerHeight);
  const value=reduced?1:Math.min(1,Math.max(0,(window.innerHeight-rect.top)/travel));
  scene.style.setProperty("--journey",value.toFixed(3));
  if(progress)progress.style.width=(value*100).toFixed(1)+"%";
 };
 const requestUpdate=()=>{if(!queued){queued=true;window.requestAnimationFrame(update);}};
 window.addEventListener("scroll",requestUpdate,{passive:true});
 window.addEventListener("resize",requestUpdate,{passive:true});
 update();
}
