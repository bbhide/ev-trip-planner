/**
 * Converts charger rows collected by hand into data/chargers/<name>.json.
 *
 *   node scripts/import-rows.mjs <rows.txt> <name>
 *
 * Each row: lat;lng;name;rating;ratingCount;address;open24h(0|1);connectors;review
 * Connectors are comma separated "Type:kW:plugs", where plugs is "T4" (4 in
 * total) or "1/2" (1 of 2 free), e.g. "CCS:120:2/2,Type2:7:T1".
 */
import fs from "node:fs";
import path from "node:path";

const [rowsFile, name] = process.argv.slice(2);
const TYPES = { CCS: "CCS2", Type2: "Type2", CHAdeMO: "CHAdeMO", "GB/T": "GBT" };

const chargers = fs
  .readFileSync(rowsFile, "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => /^-?\d+\.\d+;-?\d+\.\d+;/.test(l))
  .map((line) => {
    const [lat, lng, rawName, rating, count, address, h24, conns, review] = line.split(";");
    const cleanName = rawName.replace(/\s*·\s*Visited link/, "").trim();
    const connectors = (conns || "")
      .split(",")
      .filter(Boolean)
      .map((c) => {
        const [type, kw, plugs] = c.split(":");
        const total = plugs?.startsWith("T") ? Number(plugs.slice(1)) : Number(plugs?.split("/")[1]);
        const free = plugs?.includes("/") ? Number(plugs.split("/")[0]) : undefined;
        return {
          type: TYPES[type] ?? "Other",
          kw: Number(kw) || undefined,
          count: total || undefined,
          available: free,
        };
      });
    // Some listings carry no plug data but state their power in the name.
    const namedKw = cleanName.match(/(\d{2,3})\s*kW/i);
    if (!connectors.length && namedKw) connectors.push({ type: "CCS2", kw: Number(namedKw[1]) });
    return {
      id: `import:${lat},${lng}`,
      source: "import",
      name: cleanName,
      operator: cleanName.replace(/\s*(EV\s*)?Charging Station.*$/i, "").trim() || undefined,
      lat: Number(lat),
      lng: Number(lng),
      address: address?.replace(/^·\s*/, "").trim() || undefined,
      connectors,
      rating: rating ? Number(rating) : undefined,
      ratingCount: count ? Number(count) : undefined,
      reviews: review ? [{ text: review }] : [],
      open24h: h24 === "1" || undefined,
      url: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
    };
  });

const out = path.join("data", "chargers", `${name}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(chargers, null, 1));
console.log(`${chargers.length} chargers -> ${out}`);
