import { redirect } from "next/navigation";
import { Planner } from "@/components/planner";
import { currentUser } from "@/lib/auth";
import { listGarage, loadPrefs } from "@/lib/garage";
import { DEFAULT_SETTINGS } from "@/lib/planner/defaults";
import { vehicleName } from "@/lib/vehicles/catalog";

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const cars = listGarage(user.id);
  if (cars.length === 0) redirect("/garage");
  return (
    <Planner
      cars={cars.map((c) => ({
        id: c.id,
        name: `${c.nickname ? `${c.nickname}: ` : ""}${vehicleName(c.vehicle)}`,
        isDefault: c.isDefault,
      }))}
      defaults={{ ...DEFAULT_SETTINGS, ...loadPrefs(user.id) }}
    />
  );
}
