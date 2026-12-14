import type { Metadata } from "next";

import EnrollmentForm from "./EnrollmentForm";

export const metadata: Metadata = {
  title: "Voice enrollment — Salareen",
  robots: { index: false, follow: false },
};

export default function VoiceEnrollmentPage() {
  return <EnrollmentForm />;
}
