import Link from "next/link";
import { redirect } from "next/navigation";
import { deleteTripAction } from "../actions";
import { currentUser } from "@/lib/auth";
import { span, when } from "@/lib/format";
import { tripShareSummaries } from "@/lib/sharing";
import { listTrips } from "@/lib/trips";

const STATUS = { private: "Only me", link: "Anyone with the link", public: "Listed in Explore" };

export default async function TripsPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const trips = listTrips(user.id);
  const shares = tripShareSummaries(user.id);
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
        {trips.map((t) => {
          const share = shares[t.id];
          const count = share?.commentCount ?? 0;
          const status = (
            <>
              <span className="tag">{STATUS[share?.visibility ?? "private"]}</span>
              {count > 0 ? <span className="tag is-stone">{count} {count === 1 ? "suggestion" : "suggestions"}</span> : null}
            </>
          );
          return (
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
            {share?.token && share.visibility !== "private" ? (
              <Link href={`/t/${share.token}`} className="tags sharelink">
                {status}
              </Link>
            ) : (
              <div className="tags">{status}</div>
            )}
            <form action={deleteTripAction} style={{ marginTop: 10 }}>
              <input type="hidden" name="id" value={t.id} />
              <button type="submit" className="btn-quiet">
                Remove
              </button>
            </form>
          </div>
          );
        })}
        </div>
      </div>
    </>
  );
}
