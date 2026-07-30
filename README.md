# Flight History

A pilot's career, drawn on one globe. Enter the airport pairs you've flown and
watch glowing great-circle arcs connect them on an interactive 3D globe —
drag to rotate, scroll to zoom, hover a route to light it up.

Built as a fully static site: no backend, no accounts, no API keys. Routes are
saved in the browser (localStorage).

## Stack

- **Vite + React + TypeScript**
- **Custom canvas globe renderer** ([src/globe.ts](src/globe.ts)) — orthographic
  projection, dotted landmasses, animated great-circle arcs. No rendering
  dependencies; the whole app is ~66 kB gzipped JS.
- **World airport database** — [OurAirports](https://ourairports.com/data/)
  (public domain), preprocessed to ~49k airports in `public/airports.json`
  (large/medium/small airports + seaplane bases; heliports and closed fields
  excluded). Autocomplete searches ICAO/IATA codes, airport names, and cities
  entirely client-side.
- **Land topology** — `world-atlas` land-110m TopoJSON, sampled into the dot
  grid at load time.

## Develop

```sh
npm install
npm run dev
```

Node is expected on your PATH. (If it was installed by the setup at
`~/.local/node`, add `export PATH="$HOME/.local/node/bin:$PATH"` to your
`~/.zshrc`.)

## Build

```sh
npm run build
```

Outputs a static site in `dist/` — deployable to any static host
(Vercel, Netlify, GitHub Pages, S3…).

## Data updates

To refresh the airport database, re-run the preprocessing script against the
latest OurAirports CSVs (see `scripts/build-airports.mjs`), which regenerates
`public/airports.json`.

## Keyboard entry flow

- Type in **FROM** — ICAO (`KORD`), IATA (`ORD`), or city (`Chicago`)
- **↵** commits the highlighted suggestion and jumps to **TO**
- **↵** again commits the leg, draws the arc, and returns focus to **FROM**
  for the next leg — heads-down entry, no mouse required
- **⌫** on an empty TO field steps back to FROM; **Esc** clears
# flight-history
