"use client";

import { useActionState, useState } from "react";
import { addCarAction, type FormState } from "@/app/actions";

interface Option {
  id: string;
  name: string;
  real: string;
}

export function AddCarForm({ options }: { options: Option[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addCarAction, {});
  const [vehicleId, setVehicleId] = useState(options[0]?.id ?? "");
  const chosen = options.find((o) => o.id === vehicleId);
  return (
    <form action={action} className="panel">
      <h2 style={{ marginBottom: "0.8rem" }}>Add a car</h2>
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
      <div className="row">
        <div className="field">
          <label htmlFor="observedRangeKm">
            Range you actually get <span className="hint">km, optional</span>
          </label>
          <input id="observedRangeKm" name="observedRangeKm" type="number" min={80} max={900} placeholder="e.g. 430" />
        </div>
        <div className="field">
          <label htmlFor="observedSpeedKmh">
            At a highway speed of <span className="hint">km/h</span>
          </label>
          <input id="observedSpeedKmh" name="observedSpeedKmh" type="number" min={50} max={140} placeholder="90" />
        </div>
      </div>
      <p className="hint" style={{ marginBottom: "0.9rem" }}>
        If you give your own full-charge highway range, plans are tuned to your car and driving
        rather than to published tests.
      </p>
      <button className="btn" type="submit" disabled={pending}>
        Add car
      </button>
    </form>
  );
}
