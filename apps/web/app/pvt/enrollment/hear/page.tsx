import type { Metadata } from "next";

import HearVoice from "./HearVoice";

export const metadata: Metadata = {
  title: "Hear your voice — Salareen",
  robots: { index: false, follow: false },
};

export default function HearYourVoicePage() {
  return <HearVoice />;
}
