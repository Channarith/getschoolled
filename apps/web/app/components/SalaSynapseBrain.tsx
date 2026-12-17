"use client";

// Split-color brain behind Sala. Viewer's left is logical (cyan). Viewer's
// right is creative (gold, amber, magenta). Sparks run while she is speaking.
// Keep this component: .cursor/rules/sala-animated-brain.mdc.

import { useEffect, useId, useMemo, useState } from "react";
import { subscribeSalaSpeaking } from "../lib/tts";

type Props = {
  /** A surface that already knows Sala is talking. ORed with the speech bus. */
  speaking?: boolean;
  className?: string;
};

type Spark = {
  d: string;
  side: "logic" | "create";
  dur: number;
  delay: number;
  reverse: boolean;
  dash: string;
  width: number;
  x: number;
  y: number;
  x2: number;
  y2: number;
};

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Many short sparks, each with its own angle, so they do not share one path. */
function sparksFor(seedKey: string): Spark[] {
  const rand = mulberry32(hashSeed(seedKey) || 1);
  const out: Spark[] = [];
  const perSide = 16;
  for (const side of ["logic", "create"] as const) {
    const xMin = side === "logic" ? 8 : 104;
    const xMax = side === "logic" ? 96 : 192;
    for (let i = 0; i < perSide; i++) {
      const x = xMin + rand() * (xMax - xMin);
      const y = 10 + rand() * 118;
      const angle = rand() * Math.PI * 2;
      const len = 18 + rand() * 46;
      let x2 = x + Math.cos(angle) * len;
      let y2 = y + Math.sin(angle) * len;
      x2 = Math.min(xMax, Math.max(xMin, x2));
      y2 = Math.min(130, Math.max(8, y2));
      if (Math.hypot(x2 - x, y2 - y) < 10) {
        x2 = Math.min(xMax, Math.max(xMin, x + Math.cos(angle) * 22));
        y2 = Math.min(130, Math.max(8, y + Math.sin(angle) * 22));
      }
      const bend = (rand() - 0.5) * (rand() > 0.35 ? 48 : 14);
      const mx = (x + x2) / 2 + Math.cos(angle + Math.PI / 2) * bend;
      const my = (y + y2) / 2 + Math.sin(angle + Math.PI / 2) * bend;
      const n = (v: number) => v.toFixed(1);
      out.push({
        d: `M${n(x)} ${n(y)} Q${n(mx)} ${n(my)} ${n(x2)} ${n(y2)}`,
        side,
        dur: 1.15 + rand() * 2.05,
        delay: -rand() * 2.8,
        reverse: rand() > 0.48,
        dash: rand() > 0.5 ? "3 10" : "2 7",
        width: rand() > 0.72 ? 2.1 : 1.45,
        x, y, x2, y2,
      });
    }
  }
  return out;
}

export default function SalaSynapseBrain({ speaking = false, className }: Props) {
  const rawId = useId().replace(/:/g, "");
  const sparks = useMemo(() => sparksFor(rawId), [rawId]);
  const [fromVoice, setFromVoice] = useState(false);
  useEffect(() => subscribeSalaSpeaking(setFromVoice), []);
  const on = speaking || fromVoice;
  const logicStroke = `url(#${rawId}-logic)`;
  const createStroke = `url(#${rawId}-create)`;

  return (
    <div
      className={`sala-synapse-brain${className ? ` ${className}` : ""}`}
      data-speaking={on ? "1" : "0"}
      data-sala-brain=""
      aria-hidden
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative brain plate, not content */}
      <img
        className="sala-synapse-brain__photo"
        src="/mascots/brain-logic-create.jpg"
        alt=""
        draggable={false}
      />
      <svg className="sala-synapse-brain__sparks" viewBox="0 0 200 140" focusable="false">
        <defs>
          <linearGradient id={`${rawId}-logic`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#67e8f9" />
            <stop offset="1" stopColor="#22d3ee" />
          </linearGradient>
          <linearGradient id={`${rawId}-create`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f5d78a" />
            <stop offset="0.55" stopColor="#e8a04a" />
            <stop offset="1" stopColor="#e879f9" />
          </linearGradient>
        </defs>
        {sparks.map((spark, i) => {
          const logic = spark.side === "logic";
          const motion = {
            ["--spark-dur" as string]: `${spark.dur}s`,
            ["--spark-delay" as string]: `${spark.delay}s`,
          };
          return (
            <g key={i}>
              <path
                className={`sala-synapse-brain__spark sala-synapse-brain__spark--${spark.side}${spark.reverse ? " sala-synapse-brain__spark--rev" : ""}`}
                stroke={logic ? logicStroke : createStroke}
                strokeWidth={spark.width}
                strokeDasharray={spark.dash}
                d={spark.d}
                style={motion}
              />
              <circle
                className={`sala-synapse-brain__node sala-synapse-brain__node--${spark.side}`}
                cx={spark.x}
                cy={spark.y}
                r={logic ? 1.7 : 1.8}
                fill={logic ? "#67e8f9" : "#f5d78a"}
                style={motion}
              />
              <circle
                className={`sala-synapse-brain__traveler sala-synapse-brain__traveler--${spark.side}${spark.reverse ? " sala-synapse-brain__traveler--rev" : ""}`}
                r={logic ? 2.1 : 2.2}
                fill={logic ? "#22d3ee" : "#e879f9"}
                style={{ ...motion, offsetPath: `path('${spark.d}')` }}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
