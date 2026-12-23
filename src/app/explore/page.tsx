import Link from "next/link";
import { redirect } from "next/navigation";
import { StarIcon } from "@/components/icons";
import { currentUser } from "@/lib/auth";
import { span } from "@/lib/format";
import { listPublicTrips } from "@/lib/sharing";

const SORTS = [
  { value: "popular", label: "Popular" },
  { value: "recent", label: "Recent" },
] as const;

export default async function ExplorePage({ searchParams }: PageProps<"/explore">) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const sort = params.sort === "recent" ? "recent" : "popular";
  const trips = listPublicTrips({ sort, query });
  return (
    <>
      <header className="screen-head is-wide">
        <h1>Explore</h1>
        <p className="muted">Plans other travellers have listed. Open one to rate it or suggest a change.</p>
      </header>
      <div className="screen is-wide">
        <div className="explore-tools">
          <form action="/explore" role="search">
            <input type="hidden" name="sort" value={sort} />
            <input type="search" name="q" defaultValue={query} key={query} placeholder="Search by place" aria-label="Search plans by place" />
            <button type="submit" className="btn">
              Search
            </button>
          </form>
          <nav className="segments" aria-label="Sort plans">
            {SORTS.map((s) => (
              <Link
                key={s.value}
                href={{ pathname: "/explore", query: query ? { sort: s.value, q: query } : { sort: s.value } }}
                aria-current={sort === s.value ? "true" : undefined}
              >
                {s.label}
              </Link>
            ))}
          </nav>
        </div>

        {trips.length === 0 ? (
          <div className="empty">
            {query ? (
              <>
                <h2>No plans match &quot;{query}&quot;</h2>
                <p className="muted">Try a town or state name, or clear the search.</p>
                <p style={{ marginTop: 14 }}>
                  <Link href={`/explore?sort=${sort}`} className="btn">
                    Clear search
                  </Link>
                </p>
              </>
            ) : (
              <>
                <h2>Nothing listed yet</h2>
                <p className="muted">
                  Plans appear here when people list them. To list one of yours, open it, choose Share and pick Listed
                  in Explore.
                </p>
              </>
            )}
          </div>
        ) : null}

        <div className="cards">
          {trips.map((t) => (
            <Link key={t.token} href={`/t/${t.token}`} className={`tripcard ${t.feasible ? "" : "is-stuck"}`}>
              <strong>{t.title}</strong>
              <span>
                by {t.ownerName}, {t.carName}
                <br />
                {t.feasible
                  ? `${Math.round(t.distanceKm)} km, ${span(t.totalMin)} door to door, ${t.chargeStops} charging stops`
                  : "No workable chain of chargers was found"}
              </span>
              <span className="cardstats">
                <span>
                  {t.ratingAverage === null ? (
                    "Not rated yet"
                  ) : (
                    <>
                      <StarIcon />
                      {t.ratingAverage.toFixed(1)} ({t.ratingCount} {t.ratingCount === 1 ? "rating" : "ratings"})
                    </>
                  )}
                </span>
                <span>
                  {t.commentCount} {t.commentCount === 1 ? "comment" : "comments"}
                </span>
              </span>
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}
