import type { Metadata, Viewport } from "next";
import { Overpass } from "next/font/google";
import { TabBar } from "@/components/tab-bar";
import { currentUser } from "@/lib/auth";
import "./globals.css";

// Overpass descends from Highway Gothic, the lettering of road signs.
const overpass = Overpass({ variable: "--font-overpass", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Charge Yatra",
  description: "Plan long EV drives in India around chargers you can count on.",
  appleWebApp: { capable: true, title: "Charge Yatra", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0c5a3c",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  return (
    <html lang="en" className={overpass.variable}>
      <body>
        <div className={`app ${user ? "has-tabs" : ""}`}>
          {children}
          {user ? <TabBar /> : null}
        </div>
      </body>
    </html>
  );
}
