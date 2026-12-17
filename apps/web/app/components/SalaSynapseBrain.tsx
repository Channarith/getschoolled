"use client";

// Split-color brain behind Sala. Viewer's left is logical (cyan). Viewer's
// right is creative (gold, amber, magenta). Sparks walk the bright fibers in
// the photo. Each hop stays on a bright ridge, picks a new direction among
// those ridges, and the next life starts on a different node.
// Keep this component: .cursor/rules/sala-animated-brain.mdc.

import { useEffect, useRef, useState } from "react";
import { subscribeSalaSpeaking } from "../lib/tts";

type Props = {
  /** A surface that already knows Sala is talking. ORed with the speech bus. */
  speaking?: boolean;
  className?: string;
};

const PHOTO = "/mascots/brain-logic-create.jpg";
const LOGIC = "#22d3ee";
const CREATE = "#e879f9";
const GRID = 160;
const STEP = 1.05;
const RIDGE_FLOOR = 16;

type Peak = { x: number; y: number; side: 0 | 1 };
type Grid = { ridge: Float32Array; peaks: Peak[]; bySide: [Peak[], Peak[]] };
type Spark = {
  x: number;
  y: number;
  ang: number;
  side: 0 | 1;
  life: number;
  carry: number;
  lastPeak: number;
  trail: Array<{ x: number; y: number }>;
};
type Step = { a: number; nx: number; ny: number; score: number; turn: number };

function buildGrid(img: CanvasImageSource): Grid {
  const canvas = document.createElement("canvas");
  canvas.width = GRID;
  canvas.height = GRID;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const ridge = new Float32Array(GRID * GRID);
  const peaks: Peak[] = [];
  if (!ctx) return { ridge, peaks, bySide: [[], []] };
  ctx.drawImage(img, 0, 0, GRID, GRID);
  const data = ctx.getImageData(0, 0, GRID, GRID).data;
  const lum = new Uint8Array(GRID * GRID);
  for (let i = 0; i < GRID * GRID; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    lum[i] = r > g && r > b ? r : g > b ? g : b;
  }
  const blur = new Float32Array(GRID * GRID);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= GRID) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= GRID) continue;
          sum += lum[yy * GRID + xx];
          n += 1;
        }
      }
      blur[y * GRID + x] = sum / n;
    }
  }
  for (let i = 0; i < GRID * GRID; i++) ridge[i] = lum[i] - blur[i];
  const cands: Array<Peak & { v: number }> = [];
  for (let y = 3; y < GRID - 3; y++) {
    for (let x = 3; x < GRID - 3; x++) {
      const i = y * GRID + x;
      const v = ridge[i];
      if (v < 24 || lum[i] < 140) continue;
      if (v < ridge[i - 1] || v < ridge[i + 1] || v < ridge[i - GRID] || v < ridge[i + GRID]) continue;
      cands.push({ x, y, v, side: x < GRID * 0.5 ? 0 : 1 });
    }
  }
  cands.sort((a, b) => b.v - a.v);
  for (const cand of cands) {
    if (peaks.some((p) => (p.x - cand.x) ** 2 + (p.y - cand.y) ** 2 < 49)) continue;
    peaks.push({ x: cand.x, y: cand.y, side: cand.side });
  }
  return {
    ridge,
    peaks,
    bySide: [peaks.filter((p) => p.side === 0), peaks.filter((p) => p.side === 1)],
  };
}

function ridgeAt(grid: Grid, x: number, y: number): number {
  const ix = x | 0;
  const iy = y | 0;
  if (ix < 1 || iy < 1 || ix >= GRID - 1 || iy >= GRID - 1) return -999;
  return grid.ridge[iy * GRID + ix];
}

function respawn(spark: Spark, grid: Grid): void {
  const pool = grid.bySide[spark.side];
  const source = pool.length ? pool : grid.peaks;
  if (!source.length) return;
  let index = Math.floor(Math.random() * source.length);
  if (source.length > 1 && index === spark.lastPeak) {
    index = (index + 1 + Math.floor(Math.random() * (source.length - 1))) % source.length;
  }
  const peak = source[index];
  spark.lastPeak = index;
  spark.x = peak.x;
  spark.y = peak.y;
  spark.ang = Math.random() * Math.PI * 2;
  spark.life = 0.5 + Math.random() * 1.15;
  spark.carry = 0;
  spark.trail = [{ x: spark.x, y: spark.y }];
}

function hop(spark: Spark, grid: Grid): void {
  const options: Step[] = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const nx = spark.x + Math.cos(a) * STEP;
    const ny = spark.y + Math.sin(a) * STEP;
    const here = ridgeAt(grid, nx, ny);
    if (here < RIDGE_FLOOR) continue;
    const ahead = ridgeAt(grid, nx + Math.cos(a) * STEP * 2, ny + Math.sin(a) * STEP * 2);
    if (ahead < RIDGE_FLOOR * 0.65) continue;
    const delta = a - spark.ang;
    const turn = Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
    options.push({ a, nx, ny, score: here + ahead, turn });
  }
  if (!options.length) {
    respawn(spark, grid);
    return;
  }
  options.sort((a, b) => b.score - a.score);
  let shortlist = options.slice(0, 4);
  if (shortlist.length > 1 && Math.random() < 0.55) {
    shortlist = shortlist.slice().sort((a, b) => b.turn - a.turn).slice(0, 3);
  }
  const pick = shortlist[Math.floor(Math.random() * shortlist.length)];
  spark.ang = pick.a;
  spark.x = pick.nx;
  spark.y = pick.ny;
  const crossed = (spark.x < GRID * 0.5 ? 0 : 1) !== spark.side && spark.y < GRID * 0.72;
  if (crossed) {
    respawn(spark, grid);
    return;
  }
  spark.trail.push({ x: spark.x, y: spark.y });
  if (spark.trail.length > 14) spark.trail.shift();
}

function project(x: number, y: number, w: number, h: number): { px: number; py: number } {
  const scale = Math.max(w, h) / GRID;
  const ox = w * 0.5 - GRID * scale * 0.5;
  const oy = h * 0.38 - GRID * scale * 0.38;
  return { px: ox + x * scale, py: oy + y * scale };
}

function paint(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  sparks: Spark[],
  visible: number,
  speaking: boolean,
  still: boolean,
): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const bw = Math.max(1, Math.round(w * dpr));
  const bh = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const unit = Math.max(1, Math.max(w, h) / 480);
  const perSide = still ? 5 : visible;
  const active = sparks.slice(0, perSide).concat(sparks.slice(16, 16 + perSide));
  for (const spark of active) {
    const color = spark.side === 0 ? LOGIC : CREATE;
    const head = project(spark.x, spark.y, w, h);
    if (!still && spark.trail.length > 1) {
      ctx.lineWidth = (speaking ? 2.6 : 2.1) * unit;
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = (speaking ? 8 : 4) * unit;
      for (let p = 1; p < spark.trail.length; p++) {
        const t = p / (spark.trail.length - 1);
        ctx.globalAlpha = (speaking ? 1 : 0.85) * t * t;
        const a = project(spark.trail[p - 1].x, spark.trail[p - 1].y, w, h);
        const b = project(spark.trail[p].x, spark.trail[p].y, w, h);
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
        ctx.stroke();
      }
    }
    ctx.shadowBlur = (speaking ? 12 : 6) * unit;
    ctx.shadowColor = spark.side === 0 ? "#67e8f9" : "#f5d78a";
    ctx.globalAlpha = still ? 0.85 : 1;
    ctx.fillStyle = spark.side === 0 ? "#67e8f9" : "#f5d78a";
    ctx.beginPath();
    ctx.arc(head.px, head.py, (speaking ? 3.4 : 2.6) * unit, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}

export default function SalaSynapseBrain({ speaking = false, className }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fromVoice, setFromVoice] = useState(false);
  useEffect(() => subscribeSalaSpeaking(setFromVoice), []);
  const on = speaking || fromVoice;
  const onRef = useRef(on);
  onRef.current = on;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const live: { dead: boolean; raf: number; stop?: () => void } = { dead: false, raf: 0 };
    const img = new Image();
    img.decoding = "async";
    img.src = PHOTO;
    img.onload = () => {
      if (live.dead) return;
      const grid = buildGrid(img);
      const sparks: [Spark[], Spark[]] = [[], []];
      for (const side of [0, 1] as const) {
        for (let i = 0; i < 16; i++) {
          const spark: Spark = { x: 0, y: 0, ang: 0, side, life: 0, carry: 0, lastPeak: -1, trail: [] };
          respawn(spark, grid);
          spark.life = Math.random() * 1.4;
          sparks[side].push(spark);
        }
      }
      const flat = sparks[0].concat(sparks[1]);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
      let last = performance.now();
      const frame = (now: number) => {
        if (live.dead) return;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const speakingNow = onRef.current;
        const still = reduce.matches;
        const perSide = speakingNow ? 16 : 6;
        const w = wrap.clientWidth;
        const h = wrap.clientHeight;
        if (w > 0 && h > 0 && !still) {
          const speed = speakingNow ? 48 : 18;
          for (const side of [0, 1] as const) {
            for (let i = 0; i < perSide; i++) {
              const spark = sparks[side][i];
              spark.life -= dt;
              if (spark.life <= 0) respawn(spark, grid);
              spark.carry += dt * speed;
              let guard = 0;
              while (spark.carry >= STEP && guard < 4) {
                spark.carry -= STEP;
                hop(spark, grid);
                guard += 1;
              }
            }
          }
        }
        if (w > 0 && h > 0) paint(canvas, w, h, flat, perSide, speakingNow, still);
        if (!still) live.raf = requestAnimationFrame(frame);
      };
      const kick = () => {
        cancelAnimationFrame(live.raf);
        last = performance.now();
        live.raf = requestAnimationFrame(frame);
      };
      if (live.dead) return;
      reduce.addEventListener("change", kick);
      live.raf = requestAnimationFrame(frame);
      live.stop = () => reduce.removeEventListener("change", kick);
    };
    return () => {
      live.dead = true;
      cancelAnimationFrame(live.raf);
      live.stop?.();
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      className={`sala-synapse-brain${className ? ` ${className}` : ""}`}
      data-speaking={on ? "1" : "0"}
      data-sala-brain=""
      aria-hidden
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative brain plate, not content */}
      <img className="sala-synapse-brain__photo" src={PHOTO} alt="" draggable={false} />
      <canvas className="sala-synapse-brain__field" ref={canvasRef} />
    </div>
  );
}
