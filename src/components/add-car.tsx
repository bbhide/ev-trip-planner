"use client";

import { useActionState, useState } from "react";
import { PlusIcon } from "./icons";
import { Sheet } from "./sheet";
import { addCarAction, type FormState } from "@/app/actions";

interface Option {
  id: string;
  name: string;
  real: string;
}

/** "Add a car" button that opens the form in a sheet. */
export function AddCar({ options, openAtStart }: { options: Option[]; openAtStart: boolean }) {
  const [open, setOpen] = useState(openAtStart);
  const [state, action, pending] = useActionState<FormState, FormData>(async (prev, form) => {
    const result = await addCarAction(prev, form);
    // Close once the car has been saved.
    if (!result.error) setOpen(false);
    return result;
  }, {});
  const [vehicleId, setVehicleId] = useState(options[0]?.id ?? "");
  const chosen = options.find((o) => o.id === vehicleId);

  return (
    <>
      <button type="button" className="btn is-wide" onClick={() => setOpen(true)}>
        <PlusIcon /> Add a car
      </button>
      {open ? (
        <Sheet title="Add a car" onClose={() => setOpen(false)}>
          <form action={action}>
            {state.error ? (
              <p className="error" role="alert">
                {state.error}
              </p>
            ) : null}
            <div className="field">
              <label htmlFor="vehicleId">Model</label>
              <select id="vehicleId" name="vehicleId" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              {chosen ? <p className="hint">Published real-world range: {chosen.real}</p> : null}
            </div>
            <div className="field">
              <label htmlFor="nickname">
                Nickname <span className="hint">optional</span>
              </label>
              <input id="nickname" name="nickname" type="text" maxLength={40} />
            </div>
            <div className="two">
              <div className="field">
                <label htmlFor="observedRangeKm">
                  Range you get <span className="hint">km</span>
                </label>
                <input id="observedRangeKm" name="observedRangeKm" type="number" inputMode="numeric" min={80} max={900} placeholder="e.g. 430" />
              </div>
              <div className="field">
                <label htmlFor="observedSpeedKmh">
                  At speed <span className="hint">km/h</span>
                </label>
                <input id="observedSpeedKmh" name="observedSpeedKmh" type="number" inputMode="numeric" min={50} max={140} placeholder="90" />
              </div>
            </div>
            <p className="hint" style={{ marginBottom: 14 }}>
              Optional. If you give your own full-charge highway range, plans are tuned to your
              car and driving instead of published tests.
            </p>
            <button className="btn is-wide" type="submit" disabled={pending}>
              Add car
            </button>
          </form>
        </Sheet>
      ) : null}
    </>
  );
}
