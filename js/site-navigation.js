/* Shared, explicit page-to-page navigation for the Texas Ranch Meat experience. */
(() => {
  const path = location.pathname.replace(/index\.html$/, "").replace(/\/$/, "") || "/";
  const links = [
    { href: "/", label: "Storefront", short: "Store", step: "01", match: p => p === "/" },
    { href: "/#shop", label: "Shop collection", short: "Shop", step: "02", match: p => p === "/shop" },
    { href: "/orders/", label: "My orders", short: "Orders", step: "03", match: p => p === "/orders" },
    { href: "/profile/", label: "My profile", short: "Profile", step: "04", match: p => p === "/profile" },
    { href: "/admin/", label: "Ranch admin", short: "Admin", step: "05", match: p => p === "/admin" }
  ];
  const nav = document.createElement("nav");
  nav.className = "trm-wayfinding";
  nav.setAttribute("aria-label", "Texas Ranch Meat pages");
  const current = links.find(item => item.match(path));
  nav.innerHTML = '<span class="trm-wayfinding-label">YOUR RANCH ACCOUNT</span>' +
    links.map(item => '<a href="' + item.href + '"' +
      (current === item ? ' aria-current="page"' : '') +
      (item.step === "02" ? ' class="trm-nav-shop"' : '') +
      '><span class="trm-step">' + item.step + '</span><span>' + item.label + '</span></a>').join("");
  const header = document.querySelector("#siteHeader, .ranch-header");
  if (header) header.insertAdjacentElement("afterend", nav);
  else document.body.insertBefore(nav, document.body.firstChild);
  if (path === "/admin") {
    const adminNav = document.createElement("nav");
    adminNav.className = "trm-admin-wayfinding";
    adminNav.setAttribute("aria-label", "Ranch admin sections");
    adminNav.innerHTML = '<a href="#admin-catalog">01 · Catalogue & stock</a><a href="#admin-orders">02 · Order pipeline</a><a href="#admin-payments">03 · Payments</a>';
    nav.insertAdjacentElement("afterend", adminNav);
  }
})();
