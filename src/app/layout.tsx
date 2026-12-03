import type { Metadata } from "next";
import { Overpass } from "next/font/google";
import Link from "next/link";
import { signOut } from "./actions";
import { currentUser } from "@/lib/auth";
import "./globals.css";

// Overpass descends from Highway Gothic, the lettering of road signs.
const overpass = Overpass({ variable: "--font-overpass", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Charge Yatra",
  description: "Plan long EV drives in India around chargers you can count on.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await currentUser();
  return (
    <html lang="en" className={overpass.variable}>
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            <span className="brand-stone" aria-hidden="true" />
            Charge Yatra
          </Link>
          {user ? (
            <nav className="topnav">
              <Link href="/">Plan a trip</Link>
              <Link href="/garage">Garage</Link>
              <form action={signOut}>
                <button type="submit" className="linkish">
                  Sign out {user.name.split(" ")[0]}
                </button>
              </form>
            </nav>
          ) : null}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
