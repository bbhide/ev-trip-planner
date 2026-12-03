"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";

export interface MapStop {
  lat: number;
  lng: number;
  label: string;
  kind: "end" | "charge" | "night" | "break" | "backup";
}

const COLOURS: Record<MapStop["kind"], string> = {
  end: "#262a2e",
  charge: "#0c5a3c",
  night: "#262a2e",
  break: "#f4c20d",
  backup: "#9aa5a0",
};

/** Route line with the plan's stops. Leaflet loads only in the browser. */
export function RouteMap({ line, stops }: { line: [number, number][]; stops: MapStop[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let map: import("leaflet").Map | undefined;
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !ref.current) return;
      map = L.map(ref.current, { scrollWheelZoom: false });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 18,
      }).addTo(map);
      const path = L.polyline(line, { color: "#262a2e", weight: 5, opacity: 0.9 }).addTo(map);
      for (const s of stops) {
        const size = s.kind === "backup" ? 10 : s.kind === "break" ? 13 : 17;
        L.marker([s.lat, s.lng], {
          icon: L.divIcon({
            className: "",
            iconSize: [size, size],
            html: `<div class="map-pin" style="width:${size}px;height:${size}px;background:${COLOURS[s.kind]}"></div>`,
          }),
          title: s.label,
          zIndexOffset: s.kind === "backup" ? 0 : 500,
        })
          .bindPopup(s.label)
          .addTo(map);
      }
      map.fitBounds(path.getBounds(), { padding: [18, 18] });
    })();
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [line, stops]);

  return <div ref={ref} className="map" role="img" aria-label="Map of the route and its stops" />;
}
