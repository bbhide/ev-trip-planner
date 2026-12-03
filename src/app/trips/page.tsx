import Link from "next/link";
import { redirect } from "next/navigation";
import { deleteTripAction } from "../actions";
import { currentUser } from "@/lib/auth";
import { span, when } from "@/lib/format";
import { listTrips } from "@/lib/trips";

export default async function TripsPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const trips = listTrips(user.id);
  return (
    <>
      <header className="screen-head is-wide">
        <h1>Trips</h1>
        <p className="muted">Every plan you make is kept here, newest first.</p>
      </header>
      <div className="screen is-wide">
        {trips.length === 0 ? (
          <div className="empty">
            <h2>No trips yet</h2>
            <p className="muted">Plan a drive and it will be saved here so you can reopen it on the road.</p>
            <p style={{ marginTop: 14 }}>
              <Link href="/" className="btn">
                Plan a trip
              </Link>
            </p>
          </div>
        ) : null}
        <div className="cards">
        {trips.map((t) => (
          <div key={t.id} className={`tripcard ${t.feasible ? "" : "is-stuck"}`}>
            <Link href={`/?trip=${t.id}`} style={{ color: "inherit", textDecoration: "none", display: "block" }}>
              <strong>{t.title}</strong>
              <span>
                Leaving {when(t.departAt)}
                <br />
                {t.feasible
                  ? `${Math.round(t.distanceKm)} km, ${span(t.totalMin)} door to door, ${t.chargeStops} charging stops`
                  : "No workable chain of chargers was found"}
              </span>
            </Link>
            <form action={deleteTripAction} style={{ marginTop: 10 }}>
              <input type="hidden" name="id" value={t.id} />
              <button type="submit" className="btn-quiet">
                Remove
              </button>
            </form>
          </div>
        ))}
        </div>
      </div>
    </>
  );
}
