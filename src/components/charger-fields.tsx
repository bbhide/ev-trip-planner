"use client";

import { useId } from "react";

const POWERS = [
  { kw: 3, label: "Wall socket, about 3 kW" },
  { kw: 7.2, label: "Home charger, 7.2 kW" },
  { kw: 11, label: "Fast home charger, 11 kW" },
];

/** A switch for "there is a charger here" and, when on, how strong it is. */
export function ChargerFields({
  label,
  kw,
  startKw,
  disabled,
  onKw,
}: {
  label: string;
  /** Null when switched off. */
  kw: number | null;
  /** What switching on starts with. */
  startKw?: number | null;
  disabled?: boolean;
  onKw: (kw: number | null) => void;
}) {
  const id = useId();
  return (
    <>
      <button
        type="button"
        className="switch"
        aria-pressed={kw !== null}
        disabled={disabled}
        onClick={() => onKw(kw === null ? (startKw ?? 7.2) : null)}
      >
        <span>{label}</span>
        <i />
      </button>
      {kw === null ? null : (
        <div className="extra-row">
          <label htmlFor={id}>Charger power</label>
          <select id={id} value={kw} disabled={disabled} onChange={(e) => onKw(Number(e.target.value))}>
            {POWERS.some((p) => p.kw === kw) ? null : <option value={kw}>{kw} kW</option>}
            {POWERS.map((p) => (
              <option key={p.kw} value={p.kw}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}
