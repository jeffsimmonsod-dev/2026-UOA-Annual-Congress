"""Prints the rendered badge sheets to PDF in headless Chrome and checks them.

Checks per layout: PDF page count and size (US Letter), every badge's position
and size in inches, edge margins, cut marks outside the badges, no text spilling
out of a badge, QR printed size >= 1.4 in (measured on a 300 dpi raster of the
PDF), and every QR decodes to UOA1:<conference>:<CODE> only (no personal data).

Usage: python3 check-print.py <dir with 6up.html, 8up.html, 10up.html>
Needs: Python playwright (uses the system Chrome), poppler (pdfinfo, pdftoppm), OpenCV.
"""
import json, re, subprocess, sys
from pathlib import Path

import cv2
import numpy as np
from playwright.sync_api import sync_playwright

LAYOUTS = {  # mirrors src/lib/badgeLayout.ts
    "6up": dict(cols=2, rows=3, w=4, h=3, left=0.25, top=1, gx=0, gy=0, qr=1.6, n=13),
    "8up": dict(cols=2, rows=4, w=4, h=2.5, left=0.25, top=0.5, gx=0, gy=0, qr=1.6, n=9),
    "10up": dict(cols=2, rows=5, w=4, h=2, left=0.15625, top=0.5, gx=0.1875, gy=0, qr=1.4, n=11),
}
DPI = 300
out = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/badge-print-check")
failures = []
report = {}

def check(cond, msg):
    if not cond:
        failures.append(msg)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    page = browser.new_page()
    for lid, L in LAYOUTS.items():
        page.goto((out / f"{lid}.html").as_uri())
        dom = page.evaluate("""() => {
          const r = (el) => { const b = el.getBoundingClientRect(); return [b.left/96, b.top/96, b.width/96, b.height/96]; };
          const sheets = [...document.querySelectorAll('.badge-sheet')];
          return sheets.map((s) => {
            const sr = s.getBoundingClientRect();
            const rel = (el) => { const b = el.getBoundingClientRect(); return [(b.left-sr.left)/96, (b.top-sr.top)/96, b.width/96, b.height/96]; };
            return {
              badges: [...s.querySelectorAll('.badge')].map((b) => ({
                rect: rel(b), qr: rel(b.querySelector('.badge-qr')),
                // A word split over two lines shows up as more lines than words.
                brokenName: (() => { const f = b.querySelector('.badge-first'); const lh = parseFloat(getComputedStyle(f).lineHeight);
                  return Math.round(f.getBoundingClientRect().height / lh) > f.textContent.trim().split(/\s+/).length; })(),
                overflow: [...b.querySelectorAll('.badge-text > *, .badge-qr-col > *')].some((c) => {
                  const cb = c.getBoundingClientRect(), bb = b.getBoundingClientRect();
                  return cb.right > bb.right + 0.5 || cb.bottom > bb.bottom + 0.5 || c.scrollWidth > c.clientWidth + 1;
                }),
              })),
              cuts: [...s.querySelectorAll('[data-cut-mark]')].map(rel),
            };
          });
        }""")
        pdf = out / f"{lid}.pdf"
        page.pdf(path=str(pdf), prefer_css_page_size=True, print_background=True)
        info = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True).stdout
        pages = int(re.search(r"Pages:\s+(\d+)", info).group(1))
        size = re.search(r"Page size:\s+([\d.]+) x ([\d.]+) pts", info)
        w_in, h_in = float(size.group(1)) / 72, float(size.group(2)) / 72
        expected_pages = -(-L["n"] // (L["cols"] * L["rows"]))
        check(pages == expected_pages, f"{lid}: {pages} PDF pages, expected {expected_pages}")
        check(abs(w_in - 8.5) < 0.01 and abs(h_in - 11) < 0.01, f"{lid}: page {w_in:.2f} x {h_in:.2f} in, expected 8.5 x 11")

        # Geometry from the layout engine.
        min_edge = 99
        for s_i, sheet in enumerate(dom):
            for i, b in enumerate(sheet["badges"]):
                x, y, w, h = b["rect"]
                col, row = i % L["cols"], i // L["cols"]
                ex = L["left"] + col * (L["w"] + L["gx"]); ey = L["top"] + row * (L["h"] + L["gy"])
                check(abs(x - ex) < 0.01 and abs(y - ey) < 0.01, f"{lid} p{s_i+1} badge {i}: at ({x:.3f},{y:.3f}) expected ({ex},{ey})")
                check(abs(w - L["w"]) < 0.01 and abs(h - L["h"]) < 0.01, f"{lid} badge {i}: {w:.2f} x {h:.2f} in")
                min_edge = min(min_edge, x, y, 8.5 - (x + w), 11 - (y + h))
                check(not b["overflow"], f"{lid} p{s_i+1} badge {i}: text spills out of the badge")
                check(not b["brokenName"], f"{lid} p{s_i+1} badge {i}: first name is split in the middle of a word")
                check(abs(b["qr"][2] - L["qr"]) < 0.01, f"{lid}: QR box {b['qr'][2]:.3f} in, expected {L['qr']}")
            check(len(sheet["cuts"]) > 0, f"{lid}: no cut marks")
            for c in sheet["cuts"]:
                cx, cy, cw, ch = c
                inside = any(bx < cx + cw / 2 < bx + bw and by < cy + ch / 2 < by + bh for bx, by, bw, bh in (bb["rect"] for bb in sheet["badges"]))
                check(not inside, f"{lid}: a cut mark sits on top of a badge")
                check(cx >= 0 and cy >= 0 and cx + cw <= 8.5 and cy + ch <= 11, f"{lid}: cut mark off the page")
        check(min_edge >= 0.15 - 1e-6, f"{lid}: badge only {min_edge:.3f} in from the page edge")

        # Raster the first page of the PDF and measure / decode every QR.
        prefix = out / f"{lid}-page"
        subprocess.run(["pdftoppm", "-r", str(DPI), "-f", "1", "-l", "1", "-png", str(pdf), str(prefix)], check=True)
        png = sorted(out.glob(f"{lid}-page*.png"))[0]
        img = cv2.imread(str(png), cv2.IMREAD_GRAYSCALE)
        detector = cv2.QRCodeDetector()
        measured, payloads = [], []
        for b in dom[0]["badges"]:
            qx, qy, qw, qh = b["qr"]
            pad = 0.05  # small margin so a slightly shifted print is still inside the crop
            x0, y0 = int((qx - pad) * DPI), int((qy - pad) * DPI)
            x1, y1 = int((qx + qw + pad) * DPI), int((qy + qh + pad) * DPI)
            crop = img[y0:y1, x0:x1]
            dark = np.argwhere(crop < 128)
            (ty, tx), (by_, bx_) = dark.min(0), dark.max(0)
            # Printed QR side = extent of its dark modules (the code text starts below the crop).
            measured.append(round(min((bx_ - tx + 1), (by_ - ty + 1)) / DPI, 3))
            quiet = cv2.copyMakeBorder(crop, 60, 60, 60, 60, cv2.BORDER_CONSTANT, value=255)
            text, _, _ = detector.detectAndDecode(quiet)
            payloads.append(text)
        check(min(measured) >= 1.4 - 0.01, f"{lid}: printed QR only {min(measured)} in")
        for t in payloads:
            check(bool(re.fullmatch(r"UOA1:1:[23456789A-HJ-NP-Z]{8}", t)), f"{lid}: QR decoded to {t!r}")
        report[lid] = dict(pages=pages, page_inches=[round(w_in, 2), round(h_in, 2)], min_edge_in=round(min_edge, 3),
                           qr_printed_in=sorted(set(measured)), qr_decoded=f"{sum(1 for t in payloads if t)}/{len(payloads)}",
                           example_payload=payloads[0], cut_marks_page1=len(dom[0]["cuts"]))
    browser.close()

print(json.dumps(report, indent=2))
if failures:
    print("FAIL"); [print(" -", f) for f in failures]; sys.exit(1)
print("PASS: all layouts")
