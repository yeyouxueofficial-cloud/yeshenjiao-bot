import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { publicSiteResponse } from "../src/public-site.js";

test("public homepage is accessible without a dashboard session", async () => {
  const response = await worker.fetch(new Request("https://bot.example/"), {});
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /讓社群管理/);
  assert.match(html, /rel="canonical"/);
  assert.match(html, /og:title/);
  assert.match(html, /功能總覽/);
  assert.match(html, /管理中心/);
  assert.match(html, /常見問題/);
  assert.match(html, /官方支援社群打造的 Discord 管理/);
  assert.doesNotMatch(html, /為夜神教打造/);
  assert.match(html, /href="\/admin"/);
  assert.doesNotMatch(html, /工作人員登入/);
});

test("public information pages are independently routable", async () => {
  for (const [path, heading] of [
    ["/features", "一個中心，處理社群日常所需"],
    ["/enterprise", "商務方案與企業部署"],
    ["/commands", "指令中心"],
    ["/guide", "快速上手，無需複雜設定"],
    ["/security", "權限清晰，資料謹慎處理"],
    ["/status", "服務狀態"],
    ["/updates", "更新日誌"],
    ["/faq", "常見問題"],
    ["/about", "關於夜神"],
    ["/support", "支援與聯絡"]
  ]) {
    const response = publicSiteResponse(new Request("https://bot.example" + path));
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), new RegExp(heading));
  }
});

test("public pages use a per-response nonce CSP without unsafe-inline", async () => {
  const response = publicSiteResponse(new Request("https://bot.example/"));
  const html = await response.text();
  const csp = response.headers.get("Content-Security-Policy");
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.match(csp, /style-src 'nonce-/);
  assert.equal(response.headers.get('Strict-Transport-Security'), 'max-age=15552000; includeSubDomains');
  assert.equal(response.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(html, new RegExp('<script nonce="' + nonce + '">'));
  assert.match(html, new RegExp('<style nonce="' + nonce + '">'));
});

test("dashboard and API routes are not consumed by the public-site router", async () => {
  assert.equal(publicSiteResponse(new Request("https://bot.example/admin")), null);
  assert.equal(publicSiteResponse(new Request("https://bot.example/api/admin/me")), null);
  assert.equal(publicSiteResponse(new Request("https://bot.example/", { method: "POST" })), null);
});

test("public status page checks the live health endpoint without exposing internal configuration", async () => {
  const response = publicSiteResponse(new Request("https://bot.example/status"));
  const html = await response.text();
  assert.match(html, /fetch\("\/health"/);
  assert.doesNotMatch(html, /DISCORD_CLIENT_SECRET|SUGGESTION_IDENTITY_KEY|database_id/);
});


test("official brand avatar is served as a separately cacheable same-origin asset", async () => {
  const response = publicSiteResponse(new Request("https://bot.example/avatar.webp"));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /image\/webp/);
  assert.match(response.headers.get("cache-control"), /immutable/);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.ok(bytes.length > 10000);
  assert.deepEqual([...bytes.slice(0, 4)], [0x52, 0x49, 0x46, 0x46]);
});

test("public SEO endpoints expose a valid sitemap and keep admin paths excluded", async () => {
  const robots = await publicSiteResponse(new Request("https://bot.example/robots.txt")).text();
  assert.match(robots, /Disallow: \/admin/);
  assert.match(robots, /Sitemap: https:\/\/bot\.example\/sitemap\.xml/);
  const sitemap = await publicSiteResponse(new Request("https://bot.example/sitemap.xml")).text();
  assert.match(sitemap, /^<\?xml version="1.0"/);
  assert.match(sitemap, /<urlset[^>]+>/);
  assert.match(sitemap, /https:\/\/bot\.example\/updates/);
  assert.match(sitemap, /<\/urlset>$/);
});

test("unknown public paths return a real 404 response", async () => {
  const response = await publicSiteResponse(new Request("https://bot.example/this-page-does-not-exist"));
  assert.equal(response.status, 404);
  assert.match(await response.text(), /找不到這個頁面/);
});


test("public pages provide a focusable main landmark and an accessible mobile navigation toggle", async () => {
  const response = publicSiteResponse(new Request("https://bot.example/"));
  const html = await response.text();
  assert.match(html, /<main id="main-content" tabindex="-1">/);
  assert.match(html, /<a class="skip" href="#main-content">/);
  assert.match(html, /<button class="menu" id="menu" type="button" aria-controls="links" aria-expanded="false"/);
  assert.match(html, /<nav class="links" id="links" aria-label="主要導覽">/);
  assert.match(html, /event\.key==="Escape"/);
  assert.match(html, /menu\.focus\(\)/);
  assert.match(html, /links\.addEventListener\("click"/);
});

test("inner public pages do not nest main landmarks", async () => {
  const response = publicSiteResponse(new Request("https://bot.example/features"));
  const html = await response.text();
  assert.equal((html.match(/<main\b/g) || []).length, 1);
  assert.match(html, /<div class="page-main">/);
});


test("public pages expose route-specific SEO descriptions and noindex unknown paths", async () => {
  const home = await publicSiteResponse(new Request("https://bot.example/"));
  const homeHtml = await home.text();
  assert.match(homeHtml, /<meta name="description" content="夜神是一套為官方支援社群打造的 Discord 管理與成員服務平台。"\/>?/);
  assert.match(homeHtml, /<meta property="og:site_name" content="夜神 YESHEN">/);
  assert.match(homeHtml, /<meta name="robots" content="index, follow">/);

  const features = await publicSiteResponse(new Request("https://bot.example/features"));
  const featureHtml = await features.text();
  assert.match(featureHtml, /<meta name="description" content="從成員服務、申請審核到伺服器管理，把分散工作流程整理成清晰、可追蹤的系統。"\/>?/);
  assert.match(featureHtml, /<meta property="og:description" content="從成員服務、申請審核到伺服器管理/);

  const missing = await publicSiteResponse(new Request("https://bot.example/not-a-real-page"));
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /<meta name="robots" content="noindex, nofollow">/);
});
