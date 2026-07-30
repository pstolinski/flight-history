import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AirportDB, loadAirports, type Airport } from "./airports";
import { distanceNm, gcMidpoint } from "./geo";
import { GlobeRenderer } from "./globe";
import "./App.css";

interface Route {
  id: number;
  a: string;
  b: string;
}

const STORAGE_KEY = "flight-history.routes.v1";

function loadStoredRoutes(): [string, string][] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is [string, string] =>
        Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "string",
    );
  } catch {
    return [];
  }
}

export default function App() {
  const [db, setDb] = useState<AirportDB | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [from, setFrom] = useState("");
  const [field, setField] = useState<"from" | "to" | null>(null);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);

  const nextId = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const globeRef = useRef<GlobeRenderer | null>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const emptyFromRef = useRef<HTMLInputElement>(null);
  const emptyToRef = useRef<HTMLInputElement>(null);

  // ---- data ----
  useEffect(() => {
    let alive = true;
    loadAirports().then((loaded) => {
      if (!alive) return;
      setDb(loaded);
      const stored = loadStoredRoutes().filter(
        ([a, b]) => loaded.byIdent.has(a) && loaded.byIdent.has(b),
      );
      setRoutes(stored.map(([a, b]) => ({ id: nextId.current++, a, b })));
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(routes.map((r) => [r.a, r.b])),
    );
  }, [routes, loaded]);

  // ---- globe ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const globe = new GlobeRenderer(canvas);
    globeRef.current = globe;
    return () => {
      globe.destroy();
      globeRef.current = null;
    };
  }, []);

  useEffect(() => {
    const globe = globeRef.current;
    if (globe) globe.onHover = setHovered;
  }, []);

  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !db) return;
    globe.setRoutes(
      routes.flatMap((r) => {
        const a = db.byIdent.get(r.a);
        const b = db.byIdent.get(r.b);
        return a && b
          ? [
              {
                id: r.id,
                a: { ident: a.ident, lat: a.lat, lon: a.lon },
                b: { ident: b.ident, lat: b.lat, lon: b.lon },
              },
            ]
          : [];
      }),
    );
    globe.offsetX = routes.length > 0 ? 120 : 0;
  }, [routes, db]);

  useEffect(() => {
    globeRef.current?.setHovered(hovered);
  }, [hovered]);

  // ---- entry ----
  const suggestions = useMemo(
    () => (db && field ? db.search(query, 6) : []),
    [db, field, query],
  );

  const focusField = useCallback((which: "from" | "to") => {
    const refs =
      which === "from" ? [fromRef, emptyFromRef] : [toRef, emptyToRef];
    setTimeout(() => {
      for (const r of refs) {
        if (r.current) {
          r.current.focus();
          return;
        }
      }
    }, 0);
  }, []);

  const commit = useCallback(
    (which: "from" | "to", ap: Airport) => {
      if (which === "from") {
        setFrom(ap.ident);
        setField("to");
        setQuery("");
        setSel(0);
        focusField("to");
        globeRef.current?.flyTo(ap.lat, ap.lon);
        return;
      }
      if (!from || from === ap.ident) {
        setQuery("");
        setSel(0);
        return;
      }
      const origin = db?.byIdent.get(from);
      if (origin) {
        const mid = gcMidpoint(origin, ap);
        globeRef.current?.flyTo(mid.lat, mid.lon);
      }
      setRoutes((rs) => [...rs, { id: nextId.current++, a: from, b: ap.ident }]);
      setFrom("");
      setField("from");
      setQuery("");
      setSel(0);
      focusField("from");
    },
    [from, db, focusField],
  );

  const onKey = useCallback(
    (which: "from" | "to", e: React.KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSel((s) => Math.min(suggestions.length - 1, s + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSel((s) => Math.max(0, s - 1));
      } else if (e.key === "Escape") {
        setQuery("");
        if (which === "from") setFrom("");
      } else if (e.key === "Enter") {
        e.preventDefault();
        const pick = suggestions[sel];
        if (pick) commit(which, pick);
      } else if (e.key === "Backspace" && !query && which === "to" && from) {
        e.preventDefault();
        setFrom("");
        setField("from");
        setQuery("");
        focusField("from");
      }
    },
    [suggestions, sel, query, from, commit, focusField],
  );

  const onBlur = useCallback(() => {
    setTimeout(() => {
      const active = document.activeElement;
      const inputs = [fromRef, toRef, emptyFromRef, emptyToRef];
      if (!inputs.some((r) => r.current === active)) {
        setField(null);
        setQuery("");
      }
    }, 0);
  }, []);

  const importInputRef = useRef<HTMLInputElement>(null);

  const exportRoutes = useCallback(() => {
    const lines = ["from,to", ...routes.map((r) => `${r.a},${r.b}`)];
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "flight-history.csv";
    a.click();
    URL.revokeObjectURL(url);
  }, [routes]);

  const importRoutes = useCallback(
    (file: File) => {
      void file.text().then((text) => {
        if (!db) return;
        const pairs: [string, string][] = [];
        const trimmed = text.trim();
        if (trimmed.startsWith("[")) {
          try {
            for (const p of JSON.parse(trimmed)) {
              if (
                Array.isArray(p) &&
                typeof p[0] === "string" &&
                typeof p[1] === "string"
              ) {
                pairs.push([p[0].toUpperCase(), p[1].toUpperCase()]);
              }
            }
          } catch {
            return;
          }
        } else {
          for (const line of trimmed.split(/\r?\n/)) {
            const [a, b] = line.split(",").map((s) => s.trim().toUpperCase());
            if (a && b && a !== "FROM") pairs.push([a, b]);
          }
        }
        const valid = pairs.filter(
          ([a, b]) => db.byIdent.has(a) && db.byIdent.has(b),
        );
        if (valid.length) {
          setRoutes((rs) => [
            ...rs,
            ...valid.map(([a, b]) => ({ id: nextId.current++, a, b })),
          ]);
        }
      });
    },
    [db],
  );

  const removeRoute = useCallback((id: number) => {
    setRoutes((rs) => rs.filter((r) => r.id !== id));
    setHovered((h) => (h === id ? null : h));
  }, []);

  // ---- derived ----
  const stats = useMemo(() => {
    if (!db) return { nm: 0, airports: 0, countries: 0 };
    let nm = 0;
    const aps = new Set<string>();
    const countries = new Set<string>();
    for (const r of routes) {
      const a = db.byIdent.get(r.a);
      const b = db.byIdent.get(r.b);
      if (!a || !b) continue;
      nm += distanceNm(a, b);
      aps.add(a.ident);
      aps.add(b.ident);
      countries.add(a.country);
      countries.add(b.country);
    }
    return { nm: Math.round(nm), airports: aps.size, countries: countries.size };
  }, [db, routes]);

  const hasRoutes = routes.length > 0;
  const showEmpty = loaded && !hasRoutes;

  const fromText = field === "from" ? query : from;
  const toText = field === "to" ? query : "";

  const entryFields = (variant: "panel" | "empty") => (
    <div className={variant === "panel" ? "entry-box" : "entry-box entry-box-big"}>
      <div className="entry-field">
        <div className="entry-label">FROM</div>
        <input
          ref={variant === "panel" ? fromRef : emptyFromRef}
          value={fromText}
          onChange={(e) => {
            setField("from");
            setQuery(e.target.value);
            setSel(0);
            setFrom("");
          }}
          onFocus={() => {
            setField("from");
            setQuery(field === "from" ? query : from);
            setSel(0);
          }}
          onKeyDown={(e) => onKey("from", e)}
          onBlur={onBlur}
          placeholder={variant === "panel" ? "ICAO / city" : "KORD or Chicago"}
          spellCheck={false}
          disabled={!db}
        />
      </div>
      <div className="entry-arrow">→</div>
      <div className="entry-field">
        <div className="entry-label">TO</div>
        <input
          ref={variant === "panel" ? toRef : emptyToRef}
          value={toText}
          onChange={(e) => {
            setField("to");
            setQuery(e.target.value);
            setSel(0);
          }}
          onFocus={() => {
            setField("to");
            setQuery(field === "to" ? query : "");
            setSel(0);
          }}
          onKeyDown={(e) => onKey("to", e)}
          onBlur={onBlur}
          placeholder={variant === "panel" ? "ICAO / city" : "EGLL or London"}
          spellCheck={false}
          disabled={!db}
        />
      </div>
    </div>
  );

  const suggestList = suggestions.length > 0 && (
    <div className="suggest">
      {suggestions.map((s, i) => (
        <div
          key={s.ident}
          className={i === sel ? "suggest-row active" : "suggest-row"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => commit(field ?? "from", s)}
          onMouseMove={() => setSel(i)}
        >
          <div className="suggest-codes">
            <div className="suggest-icao">{s.ident}</div>
            <div className="suggest-iata">{s.iata || "—"}</div>
          </div>
          <div className="suggest-meta">
            <div className="suggest-name">{s.name}</div>
            <div className="suggest-place">
              {s.city ? `${s.city}, ${s.country}` : s.country}
            </div>
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="app">
      <canvas ref={canvasRef} className="globe" />
      <div className="vignette" />

      {hasRoutes && (
        <>
          <div className="panel">
            <div className="panel-header">
              <div className="panel-titles">
                <div className="panel-title">Flight History</div>
                <div className="panel-sub">Career map</div>
              </div>
              <div className="panel-count">{routes.length} legs</div>
            </div>

            <div className="entry-wrap">
              {entryFields("panel")}
              {suggestList}
            </div>

            <div className="routes fh-scroll">
              {[...routes].reverse().map((r) => {
                const a = db?.byIdent.get(r.a);
                const b = db?.byIdent.get(r.b);
                if (!a || !b) return null;
                const nm = Math.round(distanceNm(a, b));
                return (
                  <div
                    key={r.id}
                    className={
                      hovered === r.id ? "route-row route-hl" : "route-row"
                    }
                    onMouseEnter={() => setHovered(r.id)}
                    onMouseLeave={() => setHovered(null)}
                  >
                    <div className="route-main">
                      <div className="route-pair">
                        <span>{r.a}</span>
                        <span className="route-arrow">→</span>
                        <span>{r.b}</span>
                      </div>
                      <div className="route-sub">
                        {(a.city || a.name) + " – " + (b.city || b.name)}
                      </div>
                    </div>
                    <div className="route-nm">
                      <span className="route-nm-val">
                        {nm.toLocaleString("en-US")}
                      </span>
                      <span className="route-nm-unit">nm</span>
                    </div>
                    <button
                      className="route-del"
                      title="Remove leg"
                      onClick={() => removeRoute(r.id)}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="panel-foot">
              <button className="foot-btn" onClick={exportRoutes}>
                Export CSV
              </button>
              <span className="foot-sep">·</span>
              <button
                className="foot-btn"
                onClick={() => importInputRef.current?.click()}
              >
                Import
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".csv,.json,text/csv,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) importRoutes(f);
                  e.target.value = "";
                }}
              />
              <span className="foot-note">Autosaved in this browser</span>
            </div>
          </div>

          <div className="stats">
            <div className="stat">
              <div className="stat-val">{routes.length}</div>
              <div className="stat-label">Routes</div>
            </div>
            <div className="stat">
              <div className="stat-val">{stats.airports}</div>
              <div className="stat-label">Airports</div>
            </div>
            <div className="stat">
              <div className="stat-val">{stats.countries}</div>
              <div className="stat-label">Countries</div>
            </div>
            <div className="stat stat-accent">
              <div className="stat-val">{stats.nm.toLocaleString("en-US")}</div>
              <div className="stat-label">Total nm</div>
            </div>
          </div>
        </>
      )}

      {showEmpty && (
        <div className="empty-panel">
          <div className="empty-head">
            <div className="empty-title">Flight History</div>
            <div className="empty-blurb">
              Every leg you've ever flown, drawn on one globe. Add your first
              route to begin — the rest of your career follows.
            </div>
          </div>
          <div className="entry-wrap">
            {entryFields("empty")}
            {suggestList}
          </div>
          <div className="empty-hint">
            <span className="kbd">↵</span>
            <span>to commit a leg, then keep typing</span>
          </div>
        </div>
      )}

      {!loaded && (
        <div className="loading-chip">Loading airport database…</div>
      )}

      <div className="zoomctl">
        <button onClick={() => globeRef.current?.zoomIn()}>+</button>
        <button onClick={() => globeRef.current?.zoomOut()}>−</button>
        <div className="zoomctl-sep" />
        <button
          className="zoomctl-reset"
          onClick={() => globeRef.current?.resetView()}
        >
          ⌖
        </button>
      </div>
    </div>
  );
}
