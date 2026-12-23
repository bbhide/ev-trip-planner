import { notFound } from "next/navigation";
import { SharedTripScreen } from "@/components/shared-trip-screen";
import { currentUser } from "@/lib/auth";
import { getSharedTrip, getShareState } from "@/lib/sharing";

/** Open to everyone who has the link, signed in or not. */
export default async function SharedTripPage({ params }: PageProps<"/t/[token]">) {
  const { token } = await params;
  const user = await currentUser();
  const shared = getSharedTrip(token, user?.id ?? null);
  if (!shared) notFound();
  return (
    <SharedTripScreen
      key={token}
      shared={shared}
      signedIn={!!user}
      share={user && shared.isOwner ? getShareState(user.id, shared.trip.id) : null}
    />
  );
}
