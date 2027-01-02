import { test } from "node:test";
import assert from "node:assert/strict";
import { companyKey, findListing, groupPartners } from "../lib/partnerReport";
import { hasBlockedWord } from "../lib/blockedWords";
import { redactPresenterLink } from "../lib/sessionQuestions";

const shape = (groups: ReturnType<typeof groupPartners>) => groups.map((g) => [g.name, g.records.map((r) => r.key)]);
const sponsor = (id: string, name: string) => ({ id, name, tier: "gold" });
const booth = (id: number, company: string, boothNumber: string | null = null) => ({ id, company, boothNumber });
const account = (id: number, name: string, boothId: number | null = null) => ({ id, name, boothId });

test("company names compare without punctuation, accents and endings", () => {
  for (const same of ["Bausch + Lomb", "Bausch+Lomb", "Bausch & Lomb, Inc.", "BAUSCH AND LOMB INC"]) assert.equal(companyKey(same), "bausch lomb");
  assert.equal(companyKey("Dompé"), "dompe");
  assert.equal(companyKey("L'Amy America"), "lamy america");
  assert.equal(companyKey("Co"), "co");
  assert.notEqual(companyKey("VSP"), companyKey("VSP Vision"));
});

test("a booth on the exhibitor account joins only when the names start alike", () => {
  assert.deepEqual(shape(groupPartners([sponsor("s", "VSP Vision")], [booth(7, "VSP", "207")], [account(1, "VSP Vision", 207)], [])), [["VSP Vision", ["sponsor:s", "booth:7", "exhibitor:1"]]]);
  // Staff typed the printed number 36; record 36 is another company.
  assert.deepEqual(shape(groupPartners([], [booth(36, "Blue River Medical", "400")], [account(1, "Alcon", 36)], [])), [["Alcon", ["exhibitor:1"]], ["Blue River Medical", ["booth:36"]]]);
  assert.deepEqual(shape(groupPartners([], [booth(36, "Blue River", "400"), booth(9, "Alcon Labs", "36")], [account(1, "Alcon", 36)], [])), [["Alcon", ["booth:9", "exhibitor:1"]], ["Blue River", ["booth:36"]]]);
});

test("joins that point at each other, or at something deleted, don't lose a company", () => {
  const sponsors = [sponsor("a", "Alpha"), sponsor("b", "Beta"), sponsor("c", "Gamma")];
  const loop = groupPartners(sponsors, [], [], [{ key: "sponsor:a", joinedTo: "sponsor:b" }, { key: "sponsor:b", joinedTo: "sponsor:a" }, { key: "sponsor:c", joinedTo: "sponsor:b" }]);
  assert.equal(loop.length, 1);
  assert.equal(loop[0]!.records.length, 3);
  assert.equal(groupPartners(sponsors, [], [], [{ key: "sponsor:a", joinedTo: "booth:99" }, { key: "booth:98", joinedTo: "sponsor:a" }]).length, 3);
});

test("a listing is credited by the name the attendee saw", () => {
  const booths = [booth(1, "Alcon", "312"), booth(2, "Optos, Inc", "411"), booth(3, "Restoration Ophthalmics", "106"), booth(4, "Alcon", "313")];
  assert.equal(findListing({ company: "Alcon", booth: "411" }, [], booths), "booth:1");
  assert.equal(findListing({ company: "Alcon", booth: "0313" }, [], booths), "booth:4");
  assert.equal(findListing({ company: "Restoration Ophth.", booth: "106" }, [], booths), "booth:3");
  assert.equal(findListing({ company: "Somebody", booth: "106" }, [], booths), null);
  assert.equal(findListing({ sponsorId: "x" }, [{ id: "y" }], booths), null);
});

test("blocked words: clear abuse only", () => {
  for (const bad of ["fuck", "What the F*CK? fucking", "sh1t", "Bullshit!"]) assert.equal(hasBlockedWord(bad), true, bad);
  for (const fine of [
    "Does psychomotor retardation affect the fields?", "Is 20/400 in the OS worse than 1+ cells?", "Dr. Dick Smith's protocol", "Scunthorpe", "Assess the class",
    "A 4 mm pupil at 5 lux?", "$5 copay?", "Cockayne syndrome?", "Hoarding, hooking, sucking reflex?",
  ]) assert.equal(hasBlockedWord(fine), false, fine);
});

test("presenter links never reach the server log", () => {
  assert.equal(redactPresenterLink("/api/present/AbC_123-x/questions/4"), "/api/present/[private link]/questions/4");
  assert.equal(redactPresenterLink("/api/present/AbC_123-x"), "/api/present/[private link]");
  assert.equal(redactPresenterLink("/api/community/feed"), "/api/community/feed");
});
