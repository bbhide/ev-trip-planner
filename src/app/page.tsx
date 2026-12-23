import { redirect } from "next/navigation";
import { PlanScreen } from "@/components/plan-screen";
import { assistantConfigured } from "@/lib/assistant";
import { currentUser } from "@/lib/auth";
import { listGarage, loadBrief } from "@/lib/garage";
import { listPlaces } from "@/lib/places";
import { getShareState } from "@/lib/sharing";
import { getTrip, listTrips } from "@/lib/trips";
import { vehicleName } from "@/lib/vehicles/catalog";

export default async function Home({ searchParams }: PageProps<"/">) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const cars = listGarage(user.id);
  if (cars.length === 0) redirect("/garage");
  const tripId = Number((await searchParams).trip);
  const trip = tripId ? getTrip(user.id, tripId) : null;
  return (
    <PlanScreen
      // A different saved trip is a different screen: start its state afresh.
      key={trip?.id ?? "new"}
      userName={user.name}
      cars={cars.map((c) => ({
        id: c.id,
        name: `${c.nickname ? `${c.nickname}: ` : ""}${vehicleName(c.vehicle)}`,
        range: c.observedRangeKm
          ? `Tuned to your ${c.observedRangeKm} km`
          : `${c.vehicle.realWorldRangeKm.min} to ${c.vehicle.realWorldRangeKm.max} km real-world range`,
        isDefault: c.isDefault,
      }))}
      initialBrief={loadBrief(user.id)}
      recent={trip ? [] : listTrips(user.id).slice(0, 3)}
      initialTrip={trip}
      initialShare={trip ? getShareState(user.id, trip.id) : null}
      savedPlaces={listPlaces(user.id)}
      assistantAvailable={assistantConfigured()}
    />
  );
}
