// Checks the wording files (CLAUDE.md, industry profiles decision 9):
// - every base dictionary (en, ar, fr) has the same keys, and each text the
//   same {placeholders} as English;
// - each profile's override files have the same keys as each other, only
//   keys the base has (text for text), and the base's placeholders.
// Run by `pnpm lint`. Exits 1 and lists what drifted.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "../src/i18n/dictionaries");
const locales = ["en", "ar", "fr"];
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const flat = (value, prefix = [], out = new Map()) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, inner] of Object.entries(value)) flat(inner, [...prefix, key], out);
  } else {
    // Keys may hold dots of their own: the path is kept as a list.
    out.set(JSON.stringify(prefix), value);
  }
  return out;
};
const named = (key) => JSON.parse(key).join(".");
const placeholders = (text) => (typeof text === "string" ? (text.match(/\{\w+\}/g) ?? []).sort().join(" ") : "");

const problems = [];
const base = Object.fromEntries(locales.map((l) => [l, flat(read(join(dir, `${l}.json`)))]));

for (const l of locales) {
  for (const other of locales) {
    for (const key of base[other].keys()) if (!base[l].has(key)) problems.push(`${l}.json lacks ${named(key)} (in ${other}.json)`);
  }
  for (const [key, text] of base[l]) {
    if (base.en.has(key) && placeholders(text) !== placeholders(base.en.get(key))) problems.push(`${l}.json ${named(key)}: placeholders differ from English`);
  }
}

const profilesDir = join(dir, "profiles");
const profiles = existsSync(profilesDir) ? readdirSync(profilesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
for (const profile of profiles) {
  const over = Object.fromEntries(locales.map((l) => [l, flat(read(join(profilesDir, profile, `${l}.json`)))]));
  for (const l of locales) {
    for (const other of locales) {
      for (const key of over[other].keys()) if (!over[l].has(key)) problems.push(`profiles/${profile}/${l}.json lacks ${named(key)} (in ${other}.json)`);
    }
    for (const [key, text] of over[l]) {
      const under = base[l].get(key);
      if (under === undefined) problems.push(`profiles/${profile}/${l}.json ${named(key)}: not a key of ${l}.json`);
      else if (typeof under !== "string" || typeof text !== "string") problems.push(`profiles/${profile}/${l}.json ${named(key)}: must replace a text with a text`);
      else if (placeholders(text) !== placeholders(under)) problems.push(`profiles/${profile}/${l}.json ${named(key)}: placeholders differ from ${l}.json`);
    }
  }
}

if (problems.length) {
  console.error(`Dictionaries drifted (${problems.length}):\n- ${problems.slice(0, 50).join("\n- ")}`);
  process.exit(1);
}
console.log(`Dictionaries: ${base.en.size} keys in each language; profiles ${profiles.map((p) => p).join(", ") || "none"} in step.`);
