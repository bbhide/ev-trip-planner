import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Nav } from "@/components/nav";
import { currentUser } from "@/lib/auth";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Charge Yatra",
  description: "Plan long EV drives in India around chargers you can count on.",
  appleWebApp: { capable: true, title: "Charge Yatra", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#111111",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <div className={`app ${user ? "has-nav" : ""}`}>
          {user ? <Nav userName={user.name} /> : null}
          {children}
        </div>
      </body>
    </html>
  );
}
