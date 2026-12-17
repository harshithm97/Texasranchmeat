import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("storefront release wires the premium experience and catalogue enhancer", async () => {
  const html = await read("index.html");
  assert.match(html, /experience-2026\.css/);
  assert.match(html, /storefront-2026\.js/);
  assert.match(html, /id="publicProductGrid"/);
  assert.match(html, /id="basketItems"/);
  assert.match(html, /id="placeOrderBtn"/);
  assert.match(html, /id="phoneForm"/);
  assert.match(html, /id="profileCreateForm"/);
  assert.ok(html.includes('serviceWorker.register("/sw.js")'));
});

test("customer, admin and legal routes include the shared design system", async () => {
  const pages = [
    "admin.html", "admin/index.html", "orders.html", "orders/index.html",
    "profile.html", "profile/index.html", "contact/index.html",
    "privacy/index.html", "terms/index.html", "support/index.html",
    "copyright/index.html"
  ];
  for (const path of pages) {
    const html = await read(path);
    assert.match(html, /experience-2026\.css/, path + " missing shared design system");
  }
});

test("catalogue discovery controls are accessible and do not replace product data", async () => {
  const js = await read("js/storefront-2026.js");
  assert.match(js, /aria-label="Search products"/);
  assert.match(js, /aria-label="Filter by meat"/);
  assert.match(js, /aria-pressed/);
  assert.match(js, /price-low/);
  assert.match(js, /price-high/);
  assert.match(js, /MutationObserver/);
  assert.match(js, /publicProductGrid/);
  assert.doesNotMatch(js, /supabase\.from\(|insert\(|update\(|delete\(/);
});

test("service worker precaches new assets and invalidates the previous shell", async () => {
  const sw = await read("sw.js");
  assert.match(sw, /trm-shell-v7/);
  assert.match(sw, /experience-2026\.css/);
  assert.match(sw, /storefront-2026\.js/);
  assert.doesNotMatch(sw, /trm-shell-v6/);
});

test("all page navigation links use extensionless customer routes", async () => {
  const pages = ["index.html", "admin/index.html", "orders/index.html", "profile/index.html"];
  for (const path of pages) {
    const html = await read(path);
    assert.match(html, /href="\/orders\//);
    assert.match(html, /href="\/profile\//);
    assert.doesNotMatch(html, /href="\/orders\.html"/);
    assert.doesNotMatch(html, /href="\/profile\.html"/);
  }
});

test("customer navigation is hidden until authentication and protected routes return to login", async () => {
  const home = await read("index.html");
  const navigation = await read("js/site-navigation.js");
  assert.match(home, /id="navOrders"[^>]*hidden/);
  assert.match(home, /if\(!user\|\|!profile\)return/);
  assert.match(home, /ordersLink\.hidden=false/);
  assert.match(home, /params\.get\("login"\)==="1"/);
  assert.match(home, /params\.get\("next"\)/);
  assert.match(home, /location\.replace\(requested\)/);
  assert.match(navigation, /requireUser\(\)/);
  assert.match(navigation, /if \(user\)/);
  assert.match(navigation, /if \(isAdmin\)/);
  assert.match(navigation, /protectedPage && !user/);
  assert.match(navigation, /\?login=1&next=/);
  for (const path of ["orders/index.html", "profile/index.html", "admin/index.html"]) {
    const html = await read(path);
    assert.match(html, /\?login=1&next=/, path + " must return guests to login");
  }
});
