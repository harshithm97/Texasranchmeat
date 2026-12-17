/* Auth-aware page navigation for Texas Ranch Meat. */
import { supabase, requireUser } from "./supabase.js";

(() => {
  const path = location.pathname.replace(/index\\.html$/, "").replace(/\\/$/, "") || "/";
  const baseLinks = [
    { href: "/", label: "Storefront", step: "01", match: p => p === "/" },
    { href: "/#shop", label: "Shop collection", step: "02", match: p => p === "/shop" }
  ];
  const header = document.querySelector("#siteHeader, .ranch-header");
  if (!header) return;

  async function renderNavigation() {
    let user = null;
    let isAdmin = false;
    try {
      user = await requireUser();
      if (user) {
        const { data, error } = await supabase.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
        if (error) throw error;
        isAdmin = !!data;
      }
    } catch (error) {
      console.warn("Account navigation could not be verified", error);
    }

    const protectedPage = ["/orders", "/profile", "/admin"].includes(path);
    if (protectedPage && !user) {
      const next = location.pathname + location.search + location.hash;
      location.replace("/?login=1&next=" + encodeURIComponent(next));
      return;
    }

    const links = [...baseLinks];
    if (user) {
      links.push(
        { href: "/orders/", label: "My orders", step: "03", match: p => p === "/orders" },
        { href: "/profile/", label: "My profile", step: "04", match: p => p === "/profile" }
      );
      if (isAdmin) links.push({ href: "/admin/", label: "Ranch admin", step: "05", match: p => p === "/admin" });
    }

    const current = links.find(item => item.match(path));
    const nav = document.createElement("nav");
    nav.className = "trm-wayfinding";
    nav.setAttribute("aria-label", "Texas Ranch Meat pages");
    nav.innerHTML = '<span class="trm-wayfinding-label">YOUR RANCH ACCOUNT</span>' +
      links.map(item => '<a href="' + item.href + '"' +
        (current === item ? ' aria-current="page"' : '') +
        (item.step === "02" ? ' class="trm-nav-shop"' : '') +
        '><span class="trm-step">' + item.step + '</span><span>' + item.label + '</span></a>').join("");
    const oldNav = document.querySelector(".trm-wayfinding");
    if (oldNav) oldNav.replaceWith(nav);
    else header.insertAdjacentElement("afterend", nav);

    const oldAdminNav = document.querySelector(".trm-admin-wayfinding");
    if (oldAdminNav) oldAdminNav.remove();
    if (path === "/admin" && user && isAdmin) {
      const adminNav = document.createElement("nav");
      adminNav.className = "trm-admin-wayfinding";
      adminNav.setAttribute("aria-label", "Ranch admin sections");
      adminNav.innerHTML = '<a href="#admin-catalog">01 · Catalogue & stock</a><a href="#admin-orders">02 · Order pipeline</a><a href="#admin-payments">03 · Payments</a>';
      nav.insertAdjacentElement("afterend", adminNav);
    }
  }

  renderNavigation();
  supabase.auth.onAuthStateChange(() => setTimeout(renderNavigation, 0));
})();