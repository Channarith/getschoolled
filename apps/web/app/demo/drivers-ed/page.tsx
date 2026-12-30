import Link from "next/link";

import { CourseNightShell } from "../../components/ClassVenue";
import { DriversEdDemoFrame } from "../../components/DriversEdDemoFrame";

export default function DriversEdDemoPage() {
  return (
    <CourseNightShell theme="driving" className="course-stage">
      <p className="course-stage-links">
        <Link href="/">← Back to Salareen</Link>
        <Link href="/learn/drivers-ed">Full course</Link>
      </p>
      <DriversEdDemoFrame />
    </CourseNightShell>
  );
}
