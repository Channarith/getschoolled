"use client";

import { useEffect, type ReactNode } from "react";

import { useT } from "../lib/i18n";
import { venueArt, venueBackground, type VenueTheme } from "../lib/venueArt";

/** Full-bleed location plate behind a class. No caption. */
export default function ClassVenue({ locale, theme = "lesson" }: { locale: string; theme?: VenueTheme }) {
  return (
    <div
      className="sala-class-venue"
      aria-hidden
      style={{ background: venueBackground(locale, theme) }}
    />
  );
}

/** Class shell that picks the night plate from the profile language. */
export function CourseNightShell({
  theme,
  className,
  children,
}: {
  theme: VenueTheme;
  className?: string;
  children: ReactNode;
}) {
  const { locale } = useT();
  return (
    <main className={className ? `sala-class-stage ${className}` : "sala-class-stage"}>
      <ClassVenue locale={locale} theme={theme} />
      {children}
    </main>
  );
}

/**
 * Drive Mode does not import this file. Setting the CSS variable lets the
 * existing On the Go stage paint the driving plate on its next render.
 */
export function DriveVenue() {
  const { locale } = useT();
  const src = venueArt(locale, "driving");
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.getPropertyValue("--sala-venue");
    root.style.setProperty("--sala-venue", `url("${src}")`);
    return () => {
      if (previous) root.style.setProperty("--sala-venue", previous);
      else root.style.removeProperty("--sala-venue");
    };
  }, [src]);
  return null;
}
