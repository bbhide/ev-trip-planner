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
  end: "#111111",
  charge: "#1f8a4c",
  night: "#111111",
  break: "#f4c20d",
  backup: "#a6a6a6",
};

/**
 * Map of a route and its stops, or just of the chosen places before a plan
 * exists. Leaflet loads only in the browser.
 */
export function RouteMap({ line, stops }: { line: [number, number][]; stops: MapStop[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let map: import("leaflet").Map | undefined;
    let watcher: ResizeObserver | undefined;
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !ref.current) return;
      map = L.map(ref.current, { scrollWheelZoom: false });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 18,
      }).addTo(map);
      const path = line.length ? L.polyline(line, { color: "#111111", weight: 5, opacity: 0.9 }).addTo(map) : null;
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
      if (path) map.fitBounds(path.getBounds(), { padding: [18, 18] });
      else if (stops.length)
        map.fitBounds(L.latLngBounds(stops.map((s) => [s.lat, s.lng])), { padding: [60, 60], maxZoom: 9 });
      else map.setView([22.5, 79], 5); // all of India
      // The map can start hidden (phone layout) or change size with the window.
      const live = map;
      watcher = new ResizeObserver(() => live.invalidateSize());
      watcher.observe(ref.current);
    })();
    return () => {
      cancelled = true;
      watcher?.disconnect();
      map?.remove();
    };
  }, [line, stops]);

  return <div ref={ref} className="map" role="img" aria-label="Map of the route and its stops" />;
}
