// World airport database, preprocessed from OurAirports (public domain).
// Row format in /airports.json: [ident, iata, name, city, country, lat, lon, rank]
// rank: 0 large, 1 medium, 2 small w/ scheduled service, 3 small, 4 seaplane base.

export interface Airport {
  ident: string;
  iata: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  rank: number;
}

type Row = [string, string, string, string, string, number, number, number];

interface Indexed extends Airport {
  lIdent: string;
  lIata: string;
  lName: string;
  lCity: string;
}

export class AirportDB {
  readonly list: Indexed[];
  readonly byIdent = new Map<string, Airport>();

  constructor(rows: Row[]) {
    this.list = rows.map((r) => ({
      ident: r[0],
      iata: r[1],
      name: r[2],
      city: r[3],
      country: r[4],
      lat: r[5],
      lon: r[6],
      rank: r[7],
      lIdent: r[0].toLowerCase(),
      lIata: r[1].toLowerCase(),
      lName: r[2].toLowerCase(),
      lCity: r[3].toLowerCase(),
    }));
    for (const a of this.list) {
      if (!this.byIdent.has(a.ident)) this.byIdent.set(a.ident, a);
    }
  }

  search(q: string, limit = 6): Airport[] {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const scored: [number, Indexed][] = [];
    for (const a of this.list) {
      let sc = -1;
      if (a.lIdent === s || (a.lIata && a.lIata === s)) sc = 0;
      else if (a.lIdent.startsWith(s)) sc = 1;
      else if (a.lIata && a.lIata.startsWith(s)) sc = 2;
      else if (a.lCity.startsWith(s)) sc = 3;
      else if (a.lName.startsWith(s)) sc = 4;
      else if (s.length >= 3 && a.lCity.includes(s)) sc = 5;
      else if (s.length >= 4 && a.lName.includes(s)) sc = 6;
      if (sc >= 0) scored.push([sc, a]);
    }
    scored.sort(
      (x, y) =>
        x[0] - y[0] ||
        x[1].rank - y[1].rank ||
        x[1].ident.localeCompare(y[1].ident),
    );
    return scored.slice(0, limit).map((x) => x[1]);
  }
}

export async function loadAirports(): Promise<AirportDB> {
  const res = await fetch("/airports.json");
  if (!res.ok) throw new Error(`failed to load airports: ${res.status}`);
  const rows: Row[] = await res.json();
  return new AirportDB(rows);
}
