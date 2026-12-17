import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { createServer } from "http";
import express from "express";
import { ProxyTrustConfigError, addressForEachHopCount, trustProxyHopsFromEnv } from "../lib/proxyTrust";
import { AdminDashboardConfigError, adminDashboardSettings, installAdminDashboard } from "../lib/adminDashboardStatic";
import { insideDir, mapAssetDirs } from "../lib/hostPaths";
import { buildAllowedOrigins } from "../lib/cors";

test("TRUST_PROXY_HOPS: unset is 1 (Replit unchanged); only 0-5; never 'trust everything'", () => {
  assert.equal(trustProxyHopsFromEnv({}), 1);
  assert.equal(trustProxyHopsFromEnv({ TRUST_PROXY_HOPS: "" }), 1);
  assert.equal(trustProxyHopsFromEnv({ TRUST_PROXY_HOPS: " 2 " }), 2);
  assert.equal(trustProxyHopsFromEnv({ TRUST_PROXY_HOPS: "0" }), 0);
  for (const bad of ["true", "-1", "1.5", "6", "all", "loopback"]) {
    assert.throws(() => trustProxyHopsFromEnv({ TRUST_PROXY_HOPS: bad }), ProxyTrustConfigError, bad);
  }
});

test("address per hop count matches how Express reads X-Forwarded-For, and faking only works with too many hops", () => {
  // Visitor 198.51.100.7 sends a fake entry; the CDN and the load balancer each add one.
  const opts = addressForEachHopCount("10.0.0.5", "6.6.6.6, 198.51.100.7, 172.70.1.1");
  assert.deepEqual(opts.slice(0, 5).map((o) => o.address), ["10.0.0.5", "172.70.1.1", "198.51.100.7", "6.6.6.6", "6.6.6.6"]);

  // Same answer as Express itself for each hop count.
  for (const hops of [0, 1, 2, 3]) {
    const app = express();
    app.set("trust proxy", hops);
    let seen = "";
    app.get("/", (req, res) => { seen = req.ip ?? ""; res.end(); });
    const req = { method: "GET", url: "/", headers: { "x-forwarded-for": "6.6.6.6, 198.51.100.7, 172.70.1.1" }, socket: { remoteAddress: "10.0.0.5" }, connection: { remoteAddress: "10.0.0.5" } };
    // Express reads req.ip lazily via proxy-addr; call the getter on a prepared request.
    const r = Object.create(app.request, { app: { value: app } });
    Object.assign(r, req);
    seen = r.ip;
    assert.equal(seen, opts[hops].address, `hops ${hops}`);
  }
  assert.deepEqual(addressForEachHopCount("10.0.0.5", undefined, 2).map((o) => o.address), ["10.0.0.5", "10.0.0.5", "10.0.0.5"]);
});

test("dashboard serving: off unless SERVE_ADMIN_DASHBOARD=true", () => {
  assert.deepEqual(adminDashboardSettings({}), { enabled: false });
  assert.deepEqual(adminDashboardSettings({ SERVE_ADMIN_DASHBOARD: "false" }), { enabled: false });
  assert.throws(() => adminDashboardSettings({ SERVE_ADMIN_DASHBOARD: "yes" }), AdminDashboardConfigError);
  const app = express();
  assert.equal(installAdminDashboard(app, {}), false);
  assert.throws(() => installAdminDashboard(express(), { SERVE_ADMIN_DASHBOARD: "true", ADMIN_DASHBOARD_DIR: "/nonexistent-dir-for-test" }), /index\.html/);
});

test("dashboard serving: files, deep links to index.html, real 404 for missing assets, /api never shadowed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dash-"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>dash</title>");
  fs.writeFileSync(path.join(dir, "assets", "app-abc123.js"), "console.log(1)");
  // A file that tries to look like an API route inside the dashboard folder.
  fs.mkdirSync(path.join(dir, "api"));
  fs.writeFileSync(path.join(dir, "api", "healthz"), "from-dashboard");
  try {
    const app = express();
    assert.equal(installAdminDashboard(app, { SERVE_ADMIN_DASHBOARD: "true", ADMIN_DASHBOARD_DIR: dir }), true);
    app.get("/api/healthz", (_req, res) => { res.json({ status: "ok" }); });
    app.get("/{*rest}", (_req, res) => { res.status(418).send("fell through"); });
    const server = createServer(app).listen(0);
    const port = (server.address() as { port: number }).port;
    const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: "manual" });
    try {
      const redirect = await get("/admin-dashboard");
      assert.equal(redirect.status, 301);
      assert.equal(redirect.headers.get("location"), "/admin-dashboard/");
      for (const p of ["/admin-dashboard/", "/admin-dashboard/conference/1/badges", "/admin-dashboard/login?next=x"]) {
        const r = await get(p);
        assert.equal(r.status, 200, p);
        assert.match(await r.text(), /<title>dash<\/title>/, p);
        assert.equal(r.headers.get("cache-control"), "no-cache", p);
      }
      const js = await get("/admin-dashboard/assets/app-abc123.js");
      assert.equal(js.status, 200);
      assert.match(js.headers.get("cache-control") ?? "", /immutable/);
      assert.equal((await get("/admin-dashboard/assets/old-999.js")).status, 404, "stale asset is a 404, not the app");
      const api = await get("/api/healthz");
      assert.deepEqual(await api.json(), { status: "ok" }, "API answers, not the dashboard folder");
      assert.equal((await get("/admin-dashboard/../api/healthz")).status, 200);
      assert.equal((await get("/elsewhere")).status, 418, "nothing outside /admin-dashboard is touched");
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("map images: Replit paths first, then the repo folders; MAP_ASSETS_DIR first when set", () => {
  const dirs = mapAssetDirs({}, "/opt/render/project/src", "/opt/render/project/src/artifacts/api-server/dist");
  assert.equal(dirs[0], "/home/runner/workspace/artifacts/conference-app/events/uoa-2026/assets", "Replit unchanged");
  assert.ok(dirs.includes("/opt/render/project/src/artifacts/conference-app/events/uoa-2026/assets"));
  assert.equal(new Set(dirs).size, dirs.length, "no duplicates");
  assert.equal(mapAssetDirs({ MAP_ASSETS_DIR: "/srv/maps" }, "/x", "/x/a/b/dist")[0], "/srv/maps");
  // From this checkout the real map image is found.
  const repoRoot = path.resolve(process.cwd(), "../..");
  const found = mapAssetDirs({}, repoRoot, "/nowhere/a/b/c").map((d) => insideDir(d, "exhibit-hall-map.png")).find((f) => f && fs.existsSync(f));
  assert.ok(found, "exhibit-hall-map.png found relative to the repo");
  assert.equal(insideDir("/srv/maps", "../etc/passwd"), null);
  assert.equal(insideDir("/srv/maps", "a.png"), "/srv/maps/a.png");
});

test("CORS: the new address and the temporary onrender.com address come from CORS_ALLOWED_ORIGINS", () => {
  const o = buildAllowedOrigins({ CORS_ALLOWED_ORIGINS: "https://uoa-api.odchief.com, https://uoa-congress-api.onrender.com" });
  assert.ok(o.has("https://uoa-api.odchief.com"));
  assert.ok(o.has("https://uoa-congress-api.onrender.com"));
  assert.ok(!o.has("https://expo-conference-hub.replit.app"), "nothing Replit-specific unless set");
});
