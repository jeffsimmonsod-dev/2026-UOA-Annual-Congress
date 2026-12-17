# Badge print check

Renders the real `BadgeSheets` component with **fake** people and real QR codes,
prints each layout (6-up, 8-up, 10-up) to PDF in headless Chrome, and checks:
US Letter pages, badge positions and sizes, edge margins, cut marks outside the
badges, no text spilling out or names split mid-word, printed QR size of at
least 1.4 in (measured on a 300 dpi image of the PDF), and that every QR
decodes to `UOA1:<conference>:<CODE>` only.

```bash
node artifacts/admin-dashboard/scripts/print-check/render-sheets.mjs /tmp/badge-print-check
python3 artifacts/admin-dashboard/scripts/print-check/check-print.py /tmp/badge-print-check
```

Needs Chrome, Python `playwright` and `opencv-python`, and poppler (`pdfinfo`, `pdftoppm`).
Never point it at real registrants: it only uses the fake list inside `render-sheets.mjs`.
