"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

/**
 * The picture at the top of a garage card: the owner's photo if they added
 * one, else the maker's, else none. With buttons to add or remove their own.
 */
export function CarPhoto({
  garageId,
  name,
  version,
  official,
}: {
  garageId: number;
  name: string;
  /** Set when the owner has a photo; changes with it, to get past the browser's copy. */
  version: number | null;
  official?: { url: string; credit: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  // The picture that would not load, so a new one is still tried.
  const [broken, setBroken] = useState("");
  const api = `/api/garage/${garageId}/photo`;
  const own = version !== null;
  const src = own ? `${api}?v=${version}` : (official?.url ?? "");

  function send(init: RequestInit) {
    setError("");
    start(async () => {
      try {
        const res = await fetch(api, init);
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setError(data.error ?? (res.status === 413 ? "That photo is over 5 MB. Choose a smaller one." : "Could not save the photo."));
          return;
        }
        router.refresh();
      } catch {
        setError("Could not save. Check your connection and try again.");
      }
    });
  }

  function upload(input: HTMLInputElement) {
    const file = input.files?.[0];
    // So that choosing the same file again is noticed.
    input.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError("That photo is over 5 MB. Choose a smaller one.");
    const body = new FormData();
    body.set("photo", file);
    send({ method: "POST", body });
  }

  return (
    <>
      {src && src !== broken ? (
        <figure className="car-photo">
          {/* eslint-disable-next-line @next/next/no-img-element -- maker-hosted and signed-in-only pictures, not for the image optimiser */}
          <img
            src={src}
            alt={own ? `Your ${name}` : name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(src)}
            // It may have failed before React was there to hear it.
            ref={(img) => {
              if (img?.complete && img.naturalWidth === 0) setBroken(src);
            }}
          />
          {!own && official ? <figcaption>Image: {official.credit}</figcaption> : null}
        </figure>
      ) : null}
      <div className="photo-actions">
        <label className={`btn-quiet ${pending ? "is-busy" : ""}`}>
          {pending ? "Saving…" : own ? "Change photo" : "Add photo"}
          <input
            type="file"
            className="visually-hidden"
            accept="image/jpeg,image/png,image/webp"
            disabled={pending}
            aria-label={`${own ? "Change" : "Add"} photo of ${name}`}
            onChange={(e) => upload(e.target)}
          />
        </label>
        {own ? (
          <button type="button" className="btn-quiet" disabled={pending} onClick={() => send({ method: "DELETE" })}>
            Remove photo
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="error photo-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
