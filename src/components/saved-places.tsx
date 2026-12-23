"use client";

import { useState, useTransition } from "react";
import { ChargerFields } from "./charger-fields";
import { PinIcon, PlusIcon } from "./icons";
import { PlaceSheet } from "./place-sheet";
import { Sheet } from "./sheet";
import { addPlaceAction, removePlaceAction, setPlaceChargerAction } from "@/app/actions";
import type { SavedPlace } from "@/lib/places";
import type { Place } from "@/lib/trips";

const NAMES = ["Home", "Work", "Village house", "Parents"];

/** Named places on the You tab: add one by searching, then giving it a name. */
export function SavedPlaces({ initial }: { initial: SavedPlace[] }) {
  const [places, setPlaces] = useState(initial);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Place | null>(null);
  const [name, setName] = useState("");
  const [kw, setKw] = useState<number | null>(null);
  /** The saved place whose charger is being changed. */
  const [editing, setEditing] = useState<SavedPlace | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const unused = NAMES.filter((n) => !places.some((p) => p.name.toLowerCase() === n.toLowerCase()));

  function save() {
    if (!picked) return;
    start(async () => {
      const result = await addPlaceAction(name, picked, kw);
      if (result.places) {
        setPlaces(result.places);
        setPicked(null);
        setName("");
        setError("");
      } else setError(result.error ?? "Could not save that place.");
    });
  }

  function saveCharger() {
    if (!editing) return;
    start(async () => {
      try {
        setPlaces(await setPlaceChargerAction(editing.id, editing.chargerKw));
        setEditing(null);
        setError("");
      } catch {
        setError("Could not save the charger. Check your connection and try again.");
      }
    });
  }

  return (
    <>
      {places.length > 0 ? (
        <div className="rows" style={{ marginBottom: 10 }}>
          {places.map((p) => (
            <div key={p.id} className="rowline is-place">
              <PinIcon />
              <span style={{ minWidth: 0 }}>
                <strong>{p.name}</strong>
                <small>{p.label}</small>
                <span className="row-actions">
                  {p.chargerKw ? <span className="tag is-stone">Charger {p.chargerKw} kW</span> : null}
                  <button
                    type="button"
                    className="btn-quiet"
                    disabled={pending}
                    onClick={() => {
                      setError("");
                      setEditing(p);
                    }}
                    aria-label={`${p.chargerKw ? "Change" : "Add"} charger at ${p.name}`}
                  >
                    {p.chargerKw ? "Change charger" : "Add charger"}
                  </button>
                  <button
                    type="button"
                    className="btn-quiet"
                    disabled={pending}
                    onClick={() => start(async () => setPlaces(await removePlaceAction(p.id)))}
                    aria-label={`Remove ${p.name}`}
                  >
                    Remove
                  </button>
                </span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="hint" style={{ margin: "0 4px 10px" }}>
          Save the places you start from or drive to often. They show up first when you choose a
          start or destination, and the assistant knows them by name.
        </p>
      )}
      <button type="button" className="btn-quiet" onClick={() => setSearching(true)}>
        <PlusIcon /> Add a place
      </button>

      {searching ? (
        <PlaceSheet
          title="Find the place"
          onClose={() => setSearching(false)}
          onPick={(place) => {
            setPicked(place);
            setKw(null);
            setName(unused[0] ?? "");
            setSearching(false);
          }}
          onTrip={(stops) => {
            setPicked(stops[stops.length - 1]);
            setKw(null);
            setName(unused[0] ?? "");
            setSearching(false);
          }}
        />
      ) : null}

      {picked ? (
        <Sheet
          title="Name this place"
          onClose={() => setPicked(null)}
          footer={
            <button type="button" className="btn is-wide" disabled={pending || !name.trim()} onClick={save}>
              Save place
            </button>
          }
        >
          <p className="small muted" style={{ marginBottom: 12 }}>{picked.label}</p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="field">
            <label htmlFor="place-name">Name</label>
            <input id="place-name" type="text" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="tags">
            {NAMES.map((n) => (
              <button key={n} type="button" className="btn-quiet" onClick={() => setName(n)}>
                {n}
              </button>
            ))}
          </div>
          <ChargerFields label="I have a charger here" kw={kw} onKw={setKw} />
        </Sheet>
      ) : null}

      {editing ? (
        <Sheet
          title={`Charger at ${editing.name}`}
          onClose={() => setEditing(null)}
          footer={
            <button type="button" className="btn is-wide" disabled={pending} onClick={saveCharger}>
              Save charger
            </button>
          }
        >
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <ChargerFields
            label="I have a charger here"
            kw={editing.chargerKw}
            onKw={(chargerKw) => setEditing({ ...editing, chargerKw })}
          />
        </Sheet>
      ) : null}
    </>
  );
}
