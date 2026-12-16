// Run with: pnpm --filter @workspace/admin-dashboard run test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { autoMap, chunk, mappingProblem, parseCsv, toImportRows, MAX_ROWS } from "./registrantCsv.ts";
import { LAYOUTS, MIN_QR_INCHES, PAGE, fitsOnPage, pageCount, qrSize, slotPosition } from "./badgeLayout.ts";

test("Excel CSV with BOM, quotes, commas, line breaks inside quotes, CRLF", () => {
  const text = '\uFEFFFirst Name,Last Name,E-mail,Practice\r\n"Ann ""Annie""",Lee,ann@x.org,"Clear Eyes, PC"\r\nBob,"Ray\nJr.",,"=cmd|calc"\r\n\r\n';
  const r = parseCsv(text);
  assert.ok(r.ok);
  assert.deepEqual(r.csv.headers, ["First Name", "Last Name", "E-mail", "Practice"]);
  assert.deepEqual(r.csv.rows[0], ['Ann "Annie"', "Lee", "ann@x.org", "Clear Eyes, PC"]);
  assert.deepEqual(r.csv.rows[1], ["Bob", "Ray\nJr.", "", "=cmd|calc"]);
});

test("ragged rows: extra commas ignored, missing cells blank", () => {
  const r = parseCsv("first,last\nA,B,,,\nC\n");
  assert.ok(r.ok);
  assert.deepEqual(r.csv.rows, [["A", "B"], ["C", ""]]);
});

test("clear messages for unusable files", () => {
  assert.match((parseCsv("") as { error: string }).error, /empty/);
  assert.match((parseCsv('a,b\n"open,1') as { error: string }).error, /never closed/);
  assert.match((parseCsv("first,last\n") as { error: string }).error, /no people/);
  assert.match((parseCsv("ann@x.org,Ann,Lee\nbob@x.org,Bob,Ray") as { error: string }).error, /header row/);
  const big = "name\n" + Array.from({ length: MAX_ROWS + 1 }, (_, i) => `P${i}`).join("\n");
  assert.match((parseCsv(big) as { error: string }).error, /5000/);
  assert.ok(parseCsv("name\n" + Array.from({ length: MAX_ROWS }, (_, i) => `P${i}`).join("\n")).ok);
});

test("automatic column mapping by common names; missing columns are fine", () => {
  assert.deepEqual(
    autoMap(["First Name", "Last_Name", "Email Address", "Cell", "Company", "City", "ST", "Degree", "Registration Type", "Shirt size"]),
    ["firstName", "lastName", "email", "phone", "practice", "city", "state", "credentials", "attendeeType", null],
  );
  assert.deepEqual(autoMap(["Name", "Email"]), ["fullName", "email"]);
  assert.deepEqual(autoMap(["First", "Last", "Name"]), ["firstName", "lastName", null], "a 'name' column is ignored when first/last exist");
  assert.equal(mappingProblem(autoMap(["Email", "Phone"])), "Choose which column has the names (First name and Last name, or Full name).");
  assert.match(mappingProblem(["email", "email"]) ?? "", /two columns/);
  assert.equal(mappingProblem(["fullName", null]), null);
});

test("rows for the server leave out blank cells and ignored columns", () => {
  const r = parseCsv("Name,Email,Notes\nAnn Lee,,vip\n");
  assert.ok(r.ok);
  assert.deepEqual(toImportRows(r.csv, ["fullName", "email", null]), [{ fullName: "Ann Lee" }]);
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test("badge layouts fit Letter, default is 6-up 4 x 3 in, QR at least 1.4 in", () => {
  const six = LAYOUTS["6up"];
  assert.deepEqual([six.cols, six.rows, six.badgeWidth, six.badgeHeight], [2, 3, 4, 3]);
  for (const l of Object.values(LAYOUTS)) {
    assert.ok(fitsOnPage(l), l.id);
    assert.ok(qrSize(l) >= MIN_QR_INCHES, l.id);
    assert.ok(qrSize(l) <= l.badgeHeight - 0.3, `${l.id} QR leaves room for the code line`);
  }
  assert.equal(qrSize(six), 1.6);
  assert.equal(qrSize(LAYOUTS["10up"]), 1.4);
  assert.deepEqual(slotPosition(six, 0), { left: 0.25, top: 1 });
  assert.deepEqual(slotPosition(six, 5), { left: 4.25, top: 7 });
  assert.deepEqual(slotPosition(six, 6), { left: 0.25, top: 1 }, "next page");
  assert.equal(slotPosition(LAYOUTS["10up"], 1).left, 0.15625 + 4 + 0.1875);
  assert.equal(pageCount(six, 13), 3);
  assert.equal(pageCount(six, 0), 1);
  assert.equal(PAGE.width, 8.5);
});
