import type { MetadataRoute } from "next";

/** Lets the app be added to a phone's home screen and open without browser chrome. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Charge Yatra",
    short_name: "Charge Yatra",
    description: "Plan long EV drives in India around chargers you can count on.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#111111",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
