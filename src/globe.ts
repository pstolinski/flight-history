// Canvas globe renderer: orthographic projection, dotted landmasses, glowing
// great-circle arcs. Ported from the Claude Design concept for this app.

import { D2R, gcAngle, toVec, type Vec3 } from "./geo";

export interface GlobeRoute {
  id: number;
  a: { ident: string; lat: number; lon: number };
  b: { ident: string; lat: number; lon: number };
}

interface ArcState extends GlobeRoute {
  prog: number;
}

interface TopoJSON {
  transform: { scale: [number, number]; translate: [number, number] };
  arcs: [number, number][][];
  objects: { land: { geometries: { type: string; arcs: unknown[] }[] } };
}

const ACCENT = { r: 95, g: 224, b: 255 }; // #5FE0FF

// Module-level cache: land dots survive component remounts (HMR, StrictMode).
let landDots: Vec3[] | null = null;
let landPromise: Promise<Vec3[]> | null = null;

function loadLandDots(): Promise<Vec3[]> {
  if (!landPromise) {
    landPromise = fetch("/land-110m.json")
      .then((r) => r.json())
      .then((topo: TopoJSON) => sampleLandDots(topo))
      .catch(() => []);
  }
  return landPromise;
}

function sampleLandDots(topo: TopoJSON): Vec3[] {
  const t = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]] as [
        number,
        number,
      ];
    });
  });

  function ring(idxs: number[]): [number, number][] {
    const pts: [number, number][] = [];
    for (const i of idxs) {
      const rev = i < 0;
      const a = arcs[rev ? ~i : i];
      const seq = rev ? a.slice().reverse() : a;
      for (let k = pts.length ? 1 : 0; k < seq.length; k++) pts.push(seq[k]);
    }
    return pts;
  }

  interface Poly {
    rings: [number, number][][];
    bb: [number, number, number, number];
  }
  const polys: Poly[] = [];
  for (const g of topo.objects.land.geometries) {
    const list = (g.type === "Polygon" ? [g.arcs] : g.arcs) as number[][][];
    for (const rings of list) {
      const rs = rings.map(ring);
      let x0 = 999;
      let y0 = 999;
      let x1 = -999;
      let y1 = -999;
      for (const p of rs[0]) {
        if (p[0] < x0) x0 = p[0];
        if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1];
        if (p[1] > y1) y1 = p[1];
      }
      polys.push({ rings: rs, bb: [x0, y0, x1, y1] });
    }
  }

  function inRing(r: [number, number][], x: number, y: number): boolean {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0];
      const yi = r[i][1];
      const xj = r[j][0];
      const yj = r[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  const out: Vec3[] = [];
  const step = 2.0;
  for (let lat = -84; lat <= 84; lat += step) {
    const lonStep = Math.min(9, step / Math.max(0.12, Math.cos(lat * D2R)));
    for (let lon = -180; lon < 180; lon += lonStep) {
      let hit = false;
      for (let p = 0; p < polys.length && !hit; p++) {
        const bb = polys[p].bb;
        if (lon < bb[0] || lon > bb[2] || lat < bb[1] || lat > bb[3]) continue;
        let inside = false;
        for (const r of polys[p].rings) {
          if (inRing(r, lon, lat)) inside = !inside;
        }
        hit = inside;
      }
      if (hit) out.push(toVec(lat, lon));
    }
  }
  return out;
}

const HOME_ROT = { lam: -1.35, phi: 0.38 };

export class GlobeRenderer {
  onHover: (id: number | null) => void = () => {};
  /** Horizontal shift of the globe center, to clear the routes panel. */
  offsetX = 0;
  autoRotate = true;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private rot = { ...HOME_ROT };
  private zoom = 1;
  private targetZoom = 1;
  private arcs: ArcState[] = [];
  private hoveredId: number | null = null;
  private hit: { id: number; pts: [number, number][] }[] = [];
  private lastInteract = 0;
  private flight: {
    t0: number;
    dur: number;
    from: { lam: number; phi: number };
    to: { lam: number; phi: number };
  } | null = null;
  private disposers: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    this.ctx = ctx;
    this.bindPointer();
    loadLandDots().then((dots) => {
      landDots = dots;
    });
    const loop = () => {
      this.frame();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    for (const d of this.disposers) d();
    this.disposers = [];
  }

  setRoutes(routes: GlobeRoute[]) {
    const prev = new Map(this.arcs.map((a) => [a.id, a.prog]));
    this.arcs = routes.map((r) => ({ ...r, prog: prev.get(r.id) ?? 0 }));
  }

  setHovered(id: number | null) {
    this.hoveredId = id;
  }

  zoomIn() {
    this.targetZoom = Math.min(2.6, this.targetZoom * 1.18);
  }

  zoomOut() {
    this.targetZoom = Math.max(0.7, this.targetZoom / 1.18);
  }

  resetView() {
    this.targetZoom = 1;
    this.flight = null;
    this.rot = { ...HOME_ROT };
  }

  /** Ease the camera to center the given point, taking the short way around. */
  flyTo(lat: number, lon: number, dur = 1100) {
    const toPhi = Math.max(-1.2, Math.min(1.2, lat * D2R));
    const twoPi = Math.PI * 2;
    let d = (-lon * D2R - this.rot.lam) % twoPi;
    if (d > Math.PI) d -= twoPi;
    if (d < -Math.PI) d += twoPi;
    this.flight = {
      t0: performance.now(),
      dur,
      from: { lam: this.rot.lam, phi: this.rot.phi },
      to: { lam: this.rot.lam + d, phi: toPhi },
    };
  }

  private bindPointer() {
    const c = this.canvas;
    let dragging = false;
    let lx = 0;
    let ly = 0;

    const down = (e: PointerEvent) => {
      this.flight = null;
      dragging = true;
      lx = e.clientX;
      ly = e.clientY;
      c.style.cursor = "grabbing";
      c.setPointerCapture(e.pointerId);
      this.lastInteract = performance.now();
    };
    const up = () => {
      dragging = false;
      c.style.cursor = "grab";
    };
    const move = (e: PointerEvent) => {
      if (dragging) {
        const dx = e.clientX - lx;
        const dy = e.clientY - ly;
        lx = e.clientX;
        ly = e.clientY;
        this.rot.lam += dx * 0.005;
        this.rot.phi = Math.max(-1.2, Math.min(1.2, this.rot.phi + dy * 0.005));
        this.lastInteract = performance.now();
        return;
      }
      const r = c.getBoundingClientRect();
      this.pick(e.clientX - r.left, e.clientY - r.top);
    };
    const leave = () => {
      if (this.hoveredId !== null) {
        this.hoveredId = null;
        this.onHover(null);
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      this.targetZoom = Math.max(
        0.7,
        Math.min(2.6, this.targetZoom * (e.deltaY > 0 ? 0.94 : 1.06)),
      );
      this.lastInteract = performance.now();
    };

    c.addEventListener("pointerdown", down);
    c.addEventListener("pointerup", up);
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerleave", leave);
    c.addEventListener("wheel", wheel, { passive: false });
    this.disposers.push(() => {
      c.removeEventListener("pointerdown", down);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerleave", leave);
      c.removeEventListener("wheel", wheel);
    });
  }

  private pick(mx: number, my: number) {
    let best: number | null = null;
    let bd = 12;
    for (const seg of this.hit) {
      for (const p of seg.pts) {
        const d = Math.hypot(p[0] - mx, p[1] - my);
        if (d < bd) {
          bd = d;
          best = seg.id;
        }
      }
    }
    if (best !== this.hoveredId) {
      this.hoveredId = best;
      this.onHover(best);
    }
  }

  private frame() {
    if (this.flight) {
      const f = this.flight;
      const t = Math.min(1, (performance.now() - f.t0) / f.dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.rot.lam = f.from.lam + (f.to.lam - f.from.lam) * e;
      this.rot.phi = f.from.phi + (f.to.phi - f.from.phi) * e;
      this.lastInteract = performance.now();
      if (t >= 1) this.flight = null;
    }
    const idle = performance.now() - this.lastInteract > 4000;
    if (this.autoRotate && idle && this.hoveredId === null) {
      this.rot.lam += 0.00055;
    }
    this.zoom += (this.targetZoom - this.zoom) * 0.12;
    for (const a of this.arcs) {
      if (a.prog < 1) a.prog = Math.min(1, a.prog + 0.022);
    }
    this.draw();
  }

  private project(
    v: Vec3,
    cx: number,
    cy: number,
    r: number,
    alt = 1,
  ): [number, number, number] {
    const cl = Math.cos(this.rot.lam);
    const sl = Math.sin(this.rot.lam);
    const x1 = v[0] * cl - v[1] * sl;
    const y1 = v[0] * sl + v[1] * cl;
    const cp = Math.cos(this.rot.phi);
    const sp = Math.sin(this.rot.phi);
    const x2 = x1 * cp + v[2] * sp;
    const z2 = -x1 * sp + v[2] * cp;
    const s = r * alt;
    return [cx + s * y1, cy - s * z2, x2];
  }

  private draw() {
    const c = this.canvas;
    const ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (w === 0 || h === 0) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5 + this.offsetX;
    const cy = h * 0.5 + (this.offsetX ? -14 : 0);
    const r = Math.min(w, h) * 0.4 * this.zoom;
    const { r: ar, g: ag, b: ab } = ACCENT;
    const A = (a: number) => `rgba(${ar},${ag},${ab},${a})`;

    // atmosphere
    const atm = ctx.createRadialGradient(cx, cy, r * 0.94, cx, cy, r * 1.34);
    atm.addColorStop(0, A(0.16));
    atm.addColorStop(0.35, A(0.05));
    atm.addColorStop(1, A(0));
    ctx.fillStyle = atm;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.34, 0, 6.2832);
    ctx.fill();

    // sphere
    const g = ctx.createRadialGradient(
      cx - r * 0.35,
      cy - r * 0.42,
      r * 0.05,
      cx,
      cy,
      r * 1.15,
    );
    g.addColorStop(0, "#16222f");
    g.addColorStop(0.45, "#0c141e");
    g.addColorStop(1, "#050a10");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 6.2832);
    ctx.fill();

    // graticule
    ctx.strokeStyle = "rgba(150,190,220,0.055)";
    ctx.lineWidth = 1;
    for (let lat = -60; lat <= 60; lat += 30) {
      this.strokeVecs(this.parallel(lat), cx, cy, r);
    }
    for (let lon = -180; lon < 180; lon += 30) {
      this.strokeVecs(this.meridian(lon), cx, cy, r);
    }

    // land dots, bucketed by depth for a lit-limb falloff
    if (landDots) {
      const buckets: [number, number][][] = [[], [], [], []];
      for (const d of landDots) {
        const p = this.project(d, cx, cy, r);
        if (p[2] <= 0.02) continue;
        buckets[Math.min(3, Math.floor(p[2] * 4))].push([p[0], p[1]]);
      }
      const alphas = [0.1, 0.2, 0.32, 0.46];
      const size = Math.max(1.05, r * 0.0058);
      for (let b = 0; b < 4; b++) {
        ctx.fillStyle = `rgba(163,197,224,${alphas[b]})`;
        for (const p of buckets[b]) {
          ctx.fillRect(p[0] - size / 2, p[1] - size / 2, size, size);
        }
      }
    }

    // rim
    ctx.strokeStyle = A(0.2);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 6.2832);
    ctx.stroke();

    // great-circle arcs
    this.hit = [];
    const endpoints = new Map<string, { lat: number; lon: number }>();
    for (const rt of this.arcs) {
      endpoints.set(rt.a.ident, rt.a);
      endpoints.set(rt.b.ident, rt.b);
      const va = toVec(rt.a.lat, rt.a.lon);
      const vb = toVec(rt.b.lat, rt.b.lon);
      const ang = gcAngle(va, vb);
      const steps = 72;
      const k = Math.sin(ang);
      const limit = Math.max(0.02, rt.prog);
      const segs: [number, number][][] = [];
      let cur: [number, number][] = [];
      const all: [number, number][] = [];
      for (let s = 0; s <= steps; s++) {
        const t = (s / steps) * limit;
        let v: Vec3;
        if (k < 1e-6) v = va;
        else {
          const f1 = Math.sin((1 - t) * ang) / k;
          const f2 = Math.sin(t * ang) / k;
          v = [
            va[0] * f1 + vb[0] * f2,
            va[1] * f1 + vb[1] * f2,
            va[2] * f1 + vb[2] * f2,
          ];
        }
        const p = this.project(v, cx, cy, r);
        const rs = Math.hypot(p[0] - cx, p[1] - cy);
        const visible = !(p[2] < 0 && rs < r * 1.002);
        if (visible) {
          cur.push([p[0], p[1]]);
          all.push([p[0], p[1]]);
        } else if (cur.length) {
          segs.push(cur);
          cur = [];
        }
      }
      if (cur.length) segs.push(cur);
      if (all.length) this.hit.push({ id: rt.id, pts: all });

      const on = this.hoveredId === rt.id;
      ctx.lineCap = "round";
      for (const seg of segs) {
        if (seg.length < 2) continue;
        ctx.strokeStyle = A(on ? 0.26 : 0.11);
        ctx.lineWidth = on ? 9 : 6;
        this.strokePts(seg);
        ctx.strokeStyle = A(on ? 0.95 : 0.62);
        ctx.lineWidth = on ? 2.1 : 1.25;
        this.strokePts(seg);
        if (on) {
          ctx.strokeStyle = "rgba(255,255,255,0.85)";
          ctx.lineWidth = 0.8;
          this.strokePts(seg);
        }
      }
    }

    // airport endpoint dots
    const hoverRoute = this.arcs.find((a) => a.id === this.hoveredId) ?? null;
    for (const [ident, ap] of endpoints) {
      const p = this.project(toVec(ap.lat, ap.lon), cx, cy, r);
      if (p[2] <= 0.01) continue;
      const on =
        hoverRoute !== null &&
        (hoverRoute.a.ident === ident || hoverRoute.b.ident === ident);
      const rad = on ? 3.4 : 2.1;
      const gg = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], rad * 5);
      gg.addColorStop(0, A(on ? 0.55 : 0.3));
      gg.addColorStop(1, A(0));
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(p[0], p[1], rad * 5, 0, 6.2832);
      ctx.fill();
      ctx.fillStyle = on ? "#ffffff" : A(0.92);
      ctx.beginPath();
      ctx.arc(p[0], p[1], rad, 0, 6.2832);
      ctx.fill();
      if (on) this.label(ident, p[0], p[1]);
    }
  }

  private label(text: string, x: number, y: number) {
    const ctx = this.ctx;
    ctx.font =
      "600 11px -apple-system, BlinkMacSystemFont, system-ui, sans-serif";
    const tw = ctx.measureText(text).width;
    const bx = x + 10;
    const by = y - 9;
    ctx.fillStyle = "rgba(10,16,24,0.72)";
    this.roundRect(bx, by, tw + 14, 19, 9);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1;
    this.roundRect(bx, by, tw + 14, 19, 9);
    ctx.stroke();
    ctx.fillStyle = "#eef7ff";
    ctx.fillText(text, bx + 7, by + 13);
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private strokePts(pts: [number, number][]) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }

  private strokeVecs(vecs: Vec3[], cx: number, cy: number, r: number) {
    const segs: [number, number][][] = [];
    let cur: [number, number][] = [];
    for (const v of vecs) {
      const p = this.project(v, cx, cy, r);
      if (p[2] > 0) cur.push([p[0], p[1]]);
      else if (cur.length) {
        segs.push(cur);
        cur = [];
      }
    }
    if (cur.length) segs.push(cur);
    for (const s of segs) {
      if (s.length > 1) this.strokePts(s);
    }
  }

  private parallel(lat: number): Vec3[] {
    const out: Vec3[] = [];
    for (let lon = -180; lon <= 180; lon += 3) out.push(toVec(lat, lon));
    return out;
  }

  private meridian(lon: number): Vec3[] {
    const out: Vec3[] = [];
    for (let lat = -90; lat <= 90; lat += 3) out.push(toVec(lat, lon));
    return out;
  }
}
