import { Router, type Request, type Response } from "express";
import { checkAdminPin, clientIp } from "../lib/adminAuth";
import { addressForEachHopCount, trustProxyHopsFromEnv } from "../lib/proxyTrust";

/*
 * Admin-only check for a new host (docs/MIGRATION_OFF_REPLIT.md): which
 * internet address does the server think YOU have? Used once on Render to
 * confirm TRUST_PROXY_HOPS before the address switch.
 *
 * GET shows a PIN form (like /api/admin/qr-codes). POST checks the PIN and
 * shows the admin's own address as detected, plus what each hop count would
 * give. Nothing is stored or logged, and nothing here can change a setting.
 */

const router = Router();

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(body: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" /><title>Client address check</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #1e293b; padding: 24px; }
  .card { background: #fff; border: 1.5px solid #e2e8f0; border-radius: 16px; padding: 28px; max-width: 560px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 8px; } p { font-size: 14px; color: #475569; line-height: 1.5; }
  input[type=password] { width: 100%; padding: 12px; border: 1.5px solid #e2e8f0; border-radius: 10px; font-size: 15px; box-sizing: border-box; }
  button { margin-top: 14px; padding: 12px 18px; background: #4f46e5; color: #fff; border: 0; border-radius: 10px; font-weight: 700; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; } td, th { border-bottom: 1px solid #e2e8f0; padding: 6px; text-align: left; }
  .now { background: #eef2ff; font-weight: 700; } code { font-size: 13px; } .err { color: #dc2626; }
</style></head><body><div class="card">${body}</div></body></html>`;
}

const form = (error = "") => page(`<h1>Client address check</h1>
<p>Shows which internet address this server detects for you. Admin only; nothing is saved.</p>
<form method="POST" action=""><label for="pin">Admin PIN</label>
<input type="password" id="pin" name="pin" autofocus autocomplete="current-password" required />
<button type="submit">Check my address</button></form>${error ? `<p class="err">${esc(error)}</p>` : ""}`);

router.get("/admin/client-address", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(form());
});

router.post("/admin/client-address", (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const auth = checkAdminPin(clientIp(req), req.body?.pin);
  if (!auth.ok) {
    if (auth.reason === "not_configured") {
      res.status(503).type("html").send(page("<p>Admin access is not configured on this server.</p>"));
      return;
    }
    const msg = auth.reason === "locked" ? "Too many incorrect attempts. Please wait 15 minutes." : "Incorrect PIN.";
    res.status(auth.reason === "locked" ? 429 : 401).type("html").send(form(msg));
    return;
  }
  const hops = trustProxyHopsFromEnv();
  const xff = req.headers["x-forwarded-for"];
  const options = addressForEachHopCount(req.socket.remoteAddress ?? "unknown", Array.isArray(xff) ? xff.join(",") : xff);
  const cf = req.headers["cf-connecting-ip"];
  const rows = options
    .map((o) => `<tr class="${o.hops === hops ? "now" : ""}"><td>${o.hops}${o.hops === hops ? " (current)" : ""}</td><td><code>${esc(o.address)}</code></td></tr>`)
    .join("");
  res.type("html").send(page(`<h1>Client address check</h1>
<p>Detected address with the current setting (<code>TRUST_PROXY_HOPS=${hops}</code>): <strong><code>${esc(clientIp(req))}</code></strong></p>
<p><strong>How to read this:</strong> look up your own internet address (for example search "what is my IP" on this same device and network). The right setting is the <em>smallest</em> number whose address below matches yours. If the current row doesn't match, change <code>TRUST_PROXY_HOPS</code> on the server and check again. Never pick a larger number than the smallest match: anyone could then fake their address.</p>
<table><tr><th>TRUST_PROXY_HOPS</th><th>Address the server would use</th></tr>${rows}</table>
${typeof cf === "string" ? `<p>The CDN in front of the host also reports <code>${esc(cf)}</code> (header CF-Connecting-IP); it should match the right row.</p>` : ""}`));
});

export default router;
