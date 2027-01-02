/** "Bausch + Lomb" and "Bausch+Lomb, Inc." compare equal (same rule as the server's report). */
export function companyKey(name: string): string {
  const endings = new Set(["inc", "incorporated", "llc", "ltd", "corp", "corporation", "co", "company"]);
  const words = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").replace(/\band\b/g, " ")
    .split(/[^a-z0-9]+/).filter(Boolean);
  while (words.length > 1 && endings.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}
