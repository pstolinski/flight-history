// Preprocess OurAirports CSV into the compact JSON the app ships with.
// Row format: [ident, iata, name, city, country, lat, lon, rank]
import { readFileSync, writeFileSync } from "node:fs";

function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const dir = new URL(".", import.meta.url).pathname;
const countries = {};
{
  const rows = parseCSV(readFileSync(dir + "countries.csv", "utf8"));
  const h = rows[0];
  const code = h.indexOf("code"), name = h.indexOf("name");
  for (const r of rows.slice(1)) countries[r[code]] = r[name];
}

const rows = parseCSV(readFileSync(dir + "airports.csv", "utf8"));
const h = rows[0];
const col = Object.fromEntries(h.map((n, i) => [n, i]));

const TYPE_RANK = { large_airport: 0, medium_airport: 1, small_airport: 3, seaplane_base: 4 };
const out = [];
for (const r of rows.slice(1)) {
  const type = r[col.type];
  let rank = TYPE_RANK[type];
  if (rank === undefined) continue;
  const lat = parseFloat(r[col.latitude_deg]);
  const lon = parseFloat(r[col.longitude_deg]);
  if (!isFinite(lat) || !isFinite(lon)) continue;
  const scheduled = r[col.scheduled_service] === "yes";
  if (rank === 3 && scheduled) rank = 2;
  out.push([
    r[col.ident],
    r[col.iata_code] || "",
    r[col.name],
    r[col.municipality] || "",
    countries[r[col.iso_country]] || r[col.iso_country],
    Math.round(lat * 1000) / 1000,
    Math.round(lon * 1000) / 1000,
    rank,
  ]);
}
out.sort((a, b) => a[7] - b[7] || String(a[0]).localeCompare(String(b[0])));

const json = "[\n" + out.map((r) => JSON.stringify(r)).join(",\n") + "\n]\n";
writeFileSync(dir + "airports.json", json);
console.log(`airports: ${out.length}, bytes: ${json.length}`);
const byRank = {};
for (const r of out) byRank[r[7]] = (byRank[r[7]] || 0) + 1;
console.log("by rank:", byRank);
