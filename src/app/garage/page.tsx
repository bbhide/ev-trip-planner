import Link from "next/link";
import { redirect } from "next/navigation";
import { removeCarAction, setDefaultCarAction } from "../actions";
import { AddCarForm } from "@/components/add-car-form";
import { currentUser } from "@/lib/auth";
import { listGarage } from "@/lib/garage";
import { consumptionWhPerKm } from "@/lib/planner/energy";
import { VEHICLES, vehicleName } from "@/lib/vehicles/catalog";

const SPEEDS = [80, 100, 120];

export default async function GaragePage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const cars = listGarage(user.id);
  return (
    <>
      <h1>Garage</h1>
      <p className="muted" style={{ maxWidth: "68ch" }}>
        Plans start from your default car. Range below is on a full charge at a steady speed, two
        people on board, air conditioning on, 30 °C.
      </p>
      <div className="garage-grid">
        <section>
          {cars.length === 0 ? (
            <div className="empty">
              <h2>No car yet</h2>
              <p className="muted">Add the car you drive to start planning trips.</p>
            </div>
          ) : null}
          {cars.map((car) => (
            <article key={car.id} className={`car ${car.isDefault ? "is-default" : ""}`}>
              <div>
                <h2>
                  {car.nickname ? `${car.nickname}: ` : ""}
                  {vehicleName(car.vehicle)}
                </h2>
                <p className="small muted">
                  {car.vehicle.batteryKwh} kWh battery, up to {car.vehicle.dcMaxKw} kW DC charging,{" "}
                  {car.vehicle.connector} plug. Claimed {car.vehicle.claimedRangeKm} km; real world{" "}
                  {car.vehicle.realWorldRangeKm.min} to {car.vehicle.realWorldRangeKm.max} km.
                </p>
                <table className="speed-table">
                  <thead>
                    <tr>
                      <th scope="col">Steady speed</th>
                      {SPEEDS.map((s) => (
                        <th key={s} scope="col">
                          {s} km/h
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Range</th>
                      {SPEEDS.map((s) => {
                        const wh = consumptionWhPerKm(car.vehicle, {
                          speedKmh: s,
                          payloadKg: 140,
                          ambientC: 30,
                          acOn: true,
                          calibration: car.calibration,
                        });
                        return <td key={s}>{Math.round((car.vehicle.usableKwh * 1000) / wh)} km</td>;
                      })}
                    </tr>
                  </tbody>
                </table>
                <p className="small" style={{ marginTop: "0.4rem" }}>
                  {car.observedRangeKm
                    ? `Tuned to your ${car.observedRangeKm} km at ${car.observedSpeedKmh ?? 90} km/h.`
                    : "Based on published tests. Add your own range to tune it."}
                </p>
                <ul className="sources">
                  {car.vehicle.sources.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="car-actions">
                {car.isDefault ? (
                  <span className="tag good">Default</span>
                ) : (
                  <form action={setDefaultCarAction}>
                    <input type="hidden" name="id" value={car.id} />
                    <button className="btn-quiet" type="submit">
                      Make default
                    </button>
                  </form>
                )}
                <form action={removeCarAction}>
                  <input type="hidden" name="id" value={car.id} />
                  <button className="btn-quiet" type="submit">
                    Remove
                  </button>
                </form>
              </div>
            </article>
          ))}
          {cars.length > 0 ? (
            <p>
              <Link href="/" className="btn" style={{ display: "inline-block", textDecoration: "none" }}>
                Plan a trip
              </Link>
            </p>
          ) : null}
        </section>
        <AddCarForm
          options={VEHICLES.map((v) => ({
            id: v.id,
            name: vehicleName(v),
            real: `${v.realWorldRangeKm.min} to ${v.realWorldRangeKm.max} km`,
          }))}
        />
      </div>
    </>
  );
}
