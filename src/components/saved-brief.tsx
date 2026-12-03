"use client";

import { useState, useTransition } from "react";
import { BriefRows } from "./brief-rows";
import { saveBriefAction } from "@/app/actions";
import type { TripBrief } from "@/lib/planner/brief";

/** The saved brief on the You tab: edits are stored straight away. */
export function SavedBrief({ initial }: { initial: TripBrief }) {
  const [brief, setBrief] = useState(initial);
  const [saving, startSaving] = useTransition();
  return (
    <>
      <BriefRows
        brief={brief}
        onBrief={(next) => {
          setBrief(next);
          startSaving(() => saveBriefAction(next));
        }}
      />
      <p className="hint" style={{ margin: "8px 4px 0" }} aria-live="polite">
        {saving ? "Saving" : "Saved. New trips and the assistant start from this."}
      </p>
    </>
  );
}
