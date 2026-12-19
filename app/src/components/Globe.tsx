import { useEffect, useRef } from "react";
import { LAND } from "./globe-points";

/** Slowly revolving dotted globe with India marked. Drag to spin; still under prefers-reduced-motion. */
export default function Globe({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const rad = Math.PI / 180;
    const n = LAND.length / 2;
    const sinLat = new Float32Array(n), cosLat = new Float32Array(n), lon = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const la = (LAND[2 * i] / 10) * rad;
      sinLat[i] = Math.sin(la); cosLat[i] = Math.cos(la); lon[i] = (LAND[2 * i + 1] / 10) * rad;
    }
    const HOME = { lat: 22 * rad, lon: 78 * rad };
    const TILT = 18 * rad, sT = Math.sin(TILT), cT = Math.cos(TILT);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, cx = 0, cy = 0, R = 0;
    let spin = -HOME.lon - 0.7;
    let drag: { x: number; spin: number } | null = null;
    let last = performance.now(), raf = 0;

    const size = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (w > h * 1.6) { R = h * 0.72; cx = w * 0.82; cy = h * 0.5; } else { R = Math.min(w, h) * 0.4; cx = w * 0.52; cy = h * 0.42; }
    };
    const project = (sl: number, cl: number, ln: number) => {
      const d = ln + spin, cd = Math.cos(d);
      return [cl * Math.sin(d), cT * sl - sT * cl * cd, sT * sl + cT * cl * cd];
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const g = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
      g.addColorStop(0, "#2B377A"); g.addColorStop(1, "#151D42");
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255,255,255,.14)"; ctx.stroke();
      const dot = Math.max(1, R / 210);
      for (let i = 0; i < n; i++) {
        const [x, y, z] = project(sinLat[i], cosLat[i], lon[i]);
        const sx = cx + x * R, sy = cy - y * R;
        if (z < 0) { ctx.fillStyle = "rgba(201,208,232,.07)"; ctx.fillRect(sx - dot / 2, sy - dot / 2, dot, dot); }
        else { ctx.globalAlpha = 0.25 + 0.75 * z; ctx.fillStyle = "#D7DCEE"; const s = dot * (1 + z * 0.9); ctx.fillRect(sx - s / 2, sy - s / 2, s, s); ctx.globalAlpha = 1; }
      }
      const [hx, hy, hz] = project(Math.sin(HOME.lat), Math.cos(HOME.lat), HOME.lon);
      if (hz > 0) {
        const mx = cx + hx * R, my = cy - hy * R, p = reduce ? 0 : (t / 1800) % 1;
        ctx.beginPath(); ctx.arc(mx, my, 5 + p * 22, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(233,163,27,${(1 - p) * 0.8 * hz})`; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.arc(mx, my, 5, 0, Math.PI * 2); ctx.fillStyle = "#E9A31B"; ctx.globalAlpha = 0.4 + 0.6 * hz; ctx.fill(); ctx.globalAlpha = 1;
      }
    };
    const frame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05); last = now;
      if (!drag) spin += 0.12 * dt;
      draw(now); raf = requestAnimationFrame(frame);
    };
    const down = (e: PointerEvent) => { drag = { x: e.clientX, spin }; canvas.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => { if (drag) { spin = drag.spin + (e.clientX - drag.x) / R; if (reduce) draw(0); } };
    const up = () => { drag = null; };
    const onResize = () => { size(); draw(performance.now()); };

    canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up);
    addEventListener("resize", onResize);
    size();
    if (reduce) { spin = -HOME.lon; draw(0); } else raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf); removeEventListener("resize", onResize);
      canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up);
    };
  }, []);

  return <canvas ref={ref} className={className} style={{ touchAction: "pan-y", cursor: "grab" }} aria-hidden />;
}
