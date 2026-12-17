/* TRM 2026 storefront discovery layer: live catalogue remains the source of truth. */
(() => {
 const grid=document.getElementById("publicProductGrid");
 if(!grid)return;
 const imageByProduct=[
  {match:/curry|bone.?in.*goat/i,url:"https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=1100&q=88",alt:"Premium raw bone-in meat cuts prepared for curry"},
  {match:/shoulder/i,url:"https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=1100&q=88",alt:"Premium ranch meat shoulder cut"},
  {match:/leg/i,url:"https://images.unsplash.com/photo-1607623814075-e51df1bdc82f?auto=format&fit=crop&w=1100&q=88",alt:"Premium whole leg cut"},
  {match:/biryani/i,url:"https://images.unsplash.com/photo-1563379091339-03246963d96c?auto=format&fit=crop&w=1100&q=88",alt:"Biryani-style meat cut inspiration"},
  {match:/whole.*chicken|country chicken/i,url:"https://images.unsplash.com/photo-1604503468506-a8da13d82791?auto=format&fit=crop&w=1100&q=88",alt:"Whole chicken prepared for the family table"},
  {match:/breast/i,url:"https://images.unsplash.com/photo-1603360946369-dc9bb6258143?auto=format&fit=crop&w=1100&q=88",alt:"Chicken breast product photography"}
 ];
 const fallback={goat:{url:"https://images.unsplash.com/photo-1607623814075-e51df1bdc82f?auto=format&fit=crop&w=1100&q=86",alt:"Premium goat meat cuts"},chicken:{url:"https://images.unsplash.com/photo-1604503468506-a8da13d82791?auto=format&fit=crop&w=1100&q=86",alt:"Premium chicken cuts"}};
 const tools=document.createElement("div");tools.className="trm-catalog-tools";tools.innerHTML='<label class="trm-search-wrap"><input id="trmProductSearch" type="search" placeholder="Search cuts, packs and favourites…" aria-label="Search products"></label><div class="trm-filter-tabs" role="group" aria-label="Filter by meat"><button type="button" data-filter="all" aria-pressed="true">All cuts</button><button type="button" data-filter="goat" aria-pressed="false">Goat</button><button type="button" data-filter="chicken" aria-pressed="false">Chicken</button></div><label><span class="sr-only">Sort products</span><select class="trm-sort" id="trmProductSort" aria-label="Sort products"><option value="featured">Featured</option><option value="name">Name: A to Z</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></label>';
 const heading=document.querySelector(".section-heading");if(heading)heading.insertAdjacentElement("afterend",tools);else grid.before(tools);
 const resultLine=document.createElement("div");resultLine.className="trm-results-line";resultLine.innerHTML='<span id="trmResultCount">Loading collection</span><span>Live catalogue · Current availability</span>';tools.insertAdjacentElement("afterend",resultLine);
 let filter="all",query="",sort="featured",enhancing=false;
 function photoFor(name,category){return imageByProduct.find(x=>x.match.test(name))||fallback[category]||fallback.goat;}
 function enhance(){
  if(enhancing)return;enhancing=true;
  const cards=[...grid.querySelectorAll(".product-card")];
  cards.forEach(card=>{
   const name=card.querySelector("h4")?.textContent?.trim()||"Texas Ranch Meat cut";
   const category=card.closest(".product-category")?.querySelector(".category-heading h3")?.textContent?.toLowerCase().includes("chicken")?"chicken":"goat";
   const visual=card.querySelector(".product-visual");
   if(visual&&!visual.querySelector(".product-photo")){
    const chosen=photoFor(name,category),img=document.createElement("img");img.className="product-photo";img.src=chosen.url;img.alt=chosen.alt;img.loading="lazy";img.decoding="async";img.onerror=()=>{img.onerror=null;img.src=fallback[category].url;};visual.prepend(img);
   }
   card.dataset.productName=name.toLowerCase();card.dataset.productCategory=category;
   const priceText=card.querySelector(".product-bottom strong")?.textContent||"";
   card.dataset.productPrice=String(Number(priceText.replace(/[^0-9.]/g,""))||0);
  });
  apply();
  enhancing=false;
 }
 function apply(){
  const cards=[...grid.querySelectorAll(".product-card")];
  const visible=cards.filter(card=>(filter==="all"||card.dataset.productCategory===filter)&&(!query||card.dataset.productName.includes(query)));
  const sorted=[...visible];
  if(sort==="name")sorted.sort((a,b)=>a.dataset.productName.localeCompare(b.dataset.productName));
  if(sort==="price-low")sorted.sort((a,b)=>Number(a.dataset.productPrice)-Number(b.dataset.productPrice));
  if(sort==="price-high")sorted.sort((a,b)=>Number(b.dataset.productPrice)-Number(a.dataset.productPrice));
  sorted.forEach(card=>card.parentElement.append(card));
  cards.forEach(card=>card.hidden=!visible.includes(card));
  grid.querySelectorAll(".product-category").forEach(section=>{section.hidden=!section.querySelector(".product-card:not([hidden])");});
  document.getElementById("trmResultCount").textContent=visible.length+" of "+cards.length+" cuts shown";
  let empty=grid.querySelector(".trm-no-results");
  if(!visible.length){if(!empty){empty=document.createElement("div");empty.className="trm-no-results";empty.innerHTML="<h3>No cuts found</h3><p>Try another search or choose a different category.</p>";grid.append(empty);}}else empty?.remove();
  tools.querySelectorAll("[data-filter]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.filter===filter)));
 }
 tools.addEventListener("click",event=>{const button=event.target.closest("[data-filter]");if(!button)return;filter=button.dataset.filter;apply();});
 tools.querySelector("#trmProductSearch").addEventListener("input",event=>{query=event.target.value.trim().toLowerCase();apply();});
 tools.querySelector("#trmProductSort").addEventListener("change",event=>{sort=event.target.value;apply();});
 const observer=new MutationObserver(records=>{const catalogReplaced=records.some(record=>[...record.addedNodes].some(node=>node.nodeType===1&&(node.matches(".product-category")||node.querySelector?.(".product-category"))));if(catalogReplaced)enhance();});observer.observe(grid,{childList:true});
 enhance();
})();
