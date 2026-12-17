"use client";

import { DriveVenue } from "../components/ClassVenue";
import OnTheGo from "../components/OnTheGo";

/** Signed-in On the Go tab: the full course list, no sample timer, Sala on. */
export default function DrivePage() {
  return (
    <>
      <DriveVenue />
      <OnTheGo mode="full" />
    </>
  );
}
