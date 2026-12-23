"use client";

import { useCallback, useState } from "react";
import { Community } from "./community";
import { ShareIcon } from "./icons";
import { ShareSheet } from "./share-sheet";
import { TripView } from "./trip-view";
import type { SharedTrip, ShareState } from "@/lib/sharing";

/** A shared plan, read only, with what other travellers have said about it. */
export function SharedTripScreen({
  shared,
  signedIn,
  share,
}: {
  shared: SharedTrip;
  signedIn: boolean;
  /** The sharing settings, for the owner only. */
  share: ShareState | null;
}) {
  const [state, setState] = useState(share);
  const [sharing, setSharing] = useState(false);
  const closeSharing = useCallback(() => setSharing(false), []);

  // Posting or rating refreshes the page with an identical plan in a new
  // object, which would redraw the map. Keep the old one unless it changed.
  const key = JSON.stringify(shared.trip.request);
  const [held, setHeld] = useState({ key, trip: shared.trip });
  if (held.key !== key) setHeld({ key, trip: shared.trip });

  return (
    <>
      <TripView
        trip={held.trip}
        backHref={signedIn ? "/explore" : undefined}
        theirs={!shared.isOwner}
        byline={`Shared by ${shared.ownerName}, driving a ${shared.carName}`}
        below={(option) => (
          <>
            {state ? (
              <button type="button" className="btn-quiet is-wide" style={{ marginTop: 16 }} onClick={() => setSharing(true)}>
                <ShareIcon /> Sharing settings
              </button>
            ) : null}
            <Community
              token={shared.token}
              signedIn={signedIn}
              isOwner={shared.isOwner}
              rating={shared.rating}
              initialComments={shared.comments}
              stops={(option?.plan.events ?? []).flatMap((e) =>
                e.type === "charge"
                  ? [{ name: e.own ? e.placed.charger.name.split(",")[0] : e.placed.charger.name, km: e.placed.km }]
                  : [],
              )}
            />
          </>
        )}
      />
      {sharing && state ? (
        <ShareSheet tripId={shared.trip.id} state={state} onState={setState} onClose={closeSharing} />
      ) : null}
    </>
  );
}
