"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { salaMouthClock } from "../lib/tts";
import {
  TALK_FPS,
  TALK_FRAME_COUNT,
  TALK_FRAME_PEAK,
  TALK_MOUTH_BOX,
  talkBabble,
  talkSheetSrc,
  talkTimeline,
  type TalkFrame,
} from "../lib/mascotTalk";

const BODY = "/mascots/talk/rest.png";

type SalaTalkingMascotProps = {
  speaking?: boolean;
  text?: string;
  language?: string;
  className?: string;
  alt?: string;
  style?: CSSProperties;
};

function preload(frames: TalkFrame[]): void {
  const seen = new Set<string>();
  for (const frame of frames) {
    const src = talkSheetSrc(frame.sprite);
    if (seen.has(src)) continue;
    seen.add(src);
    const img = new Image();
    img.src = src;
  }
}

/**
 * Sandstone Sala with a 30fps mouth. The body stays on `rest.png`. Each
 * pronunciation is a 12-frame strip laid over the mouth, so the jaw can open
 * without the rest of the figure shimmering.
 */
export default function SalaTalkingMascot({
  speaking,
  text,
  language = "en",
  className,
  alt = "Sala",
  style,
}: SalaTalkingMascotProps) {
  const mouthRef = useRef<HTMLDivElement>(null);
  const box = TALK_MOUTH_BOX;

  useEffect(() => {
    const el = mouthRef.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let key = "";
    let timeline: TalkFrame[] = [];
    let started = performance.now();
    let raf = 0;

    const hide = () => {
      el.style.opacity = "0";
    };
    const apply = (pose: TalkFrame) => {
      if (pose.sprite === "rest" && pose.frame === 0) {
        hide();
        return;
      }
      const src = talkSheetSrc(pose.sprite);
      if (el.dataset.src !== src) {
        el.style.backgroundImage = `url("${src}")`;
        el.dataset.src = src;
      }
      const pos = (pose.frame / TALK_FRAME_PEAK) * 100;
      el.style.backgroundPosition = `${pos}% 0%`;
      el.style.opacity = "1";
    };

    const tick = (now: number) => {
      const clock = salaMouthClock();
      const on = speaking !== undefined ? speaking : clock.speaking;
      const line = (text || "").trim() || (on ? clock.text.trim() : "");
      if (!on) {
        hide();
        raf = requestAnimationFrame(tick);
        return;
      }
      const nextKey = `${language}|${line}`;
      if (nextKey !== key) {
        key = nextKey;
        timeline = line ? talkTimeline(language, line) : talkBabble();
        started = now;
        preload(timeline);
      }
      if (!timeline.length) {
        hide();
        raf = requestAnimationFrame(tick);
        return;
      }
      let idx = 0;
      if (reduce) {
        idx = timeline.findIndex((frame) => frame.frame === TALK_FRAME_PEAK);
        if (idx < 0) idx = 0;
      } else if (clock.progress != null && line) {
        idx = Math.min(timeline.length - 1, Math.floor(clock.progress * (timeline.length - 1)));
      } else {
        const step = Math.floor((now - started) / (1000 / TALK_FPS));
        idx = line ? Math.min(timeline.length - 1, step) : (step % timeline.length);
      }
      apply(timeline[idx] ?? timeline[0]);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [speaking, text, language]);

  return (
    <span className={`sala-talk-sprite${className ? ` ${className}` : ""}`} style={style}>
      <style>{`
        .sala-talk-sprite { position: relative; display: inline-block; line-height: 0; vertical-align: bottom; aspect-ratio: ${box.canvasW} / ${box.canvasH}; }
        .sala-talk-sprite__body { display: block; width: 100%; height: 100%; object-fit: fill; }
        .sala-talk-sprite__mouth {
          position: absolute; pointer-events: none; opacity: 0;
          left: ${(box.x / box.canvasW) * 100}%;
          top: ${(box.y / box.canvasH) * 100}%;
          width: ${(box.w / box.canvasW) * 100}%;
          height: ${(box.h / box.canvasH) * 100}%;
          background-repeat: no-repeat;
          background-size: ${TALK_FRAME_COUNT * 100}% 100%;
          background-position: 0% 0%;
        }
      `}</style>
      {/* eslint-disable-next-line @next/next/no-img-element -- mouth frames are swapped every 1/30s */}
      <img className="sala-talk-sprite__body" src={BODY} alt={alt} draggable={false} />
      <div ref={mouthRef} className="sala-talk-sprite__mouth" aria-hidden />
    </span>
  );
}
