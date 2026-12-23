import { redirect } from "next/navigation";
import { removeCarAction, setDefaultCarAction } from "../actions";
import { AddCar } from "@/components/add-car";
import { CarPhoto } from "@/components/car-photo";
import { currentUser } from "@/lib/auth";
import { findCarPhoto } from "@/lib/car-photos";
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
      <header className="screen-head is-wide">
        <h1>Garage</h1>
        <p className="muted">
          {cars.length
            ? "Plans start from your default car. Range is on a full charge, two on board, 30 °C."
            : "Add the car you drive. Every plan starts from its real range."}
        </p>
      </header>
      <div className="screen is-wide">
        <div className="cards" style={{ marginBottom: 14 }}>
        {cars.map((car) => {
          const ranges = SPEEDS.map((speed) => {
            const wh = consumptionWhPerKm(car.vehicle, {
              speedKmh: speed,
              payloadKg: 140,
              ambientC: 30,
              acOn: true,
              calibration: car.calibration,
            });
            return Math.round((car.vehicle.usableKwh * 1000) / wh);
          });
          const longest = Math.max(...ranges);
          return (
            <article key={car.id} className={`car ${car.isDefault ? "is-default" : ""}`}>
              <CarPhoto
                garageId={car.id}
                name={vehicleName(car.vehicle)}
                version={car.hasPhoto ? (findCarPhoto(car.id)?.version ?? null) : null}
                official={car.vehicle.image}
              />
              <h2>
                {car.nickname ? `${car.nickname}: ` : ""}
                {vehicleName(car.vehicle)}
              </h2>
              <p>
                {car.vehicle.batteryKwh} kWh, up to {car.vehicle.dcMaxKw} kW DC, {car.vehicle.connector}.{" "}
                {car.observedRangeKm
                  ? `Tuned to your ${car.observedRangeKm} km at ${car.observedSpeedKmh ?? 90} km/h.`
                  : "Based on published tests."}
              </p>
              <div className="reach" aria-label="Range by steady speed">
                {SPEEDS.map((speed, i) => (
                  <div key={speed}>
                    <span>{speed} km/h</span>
                    <i style={{ width: `${(ranges[i] / longest) * 100}%` }} />
                    <span>{ranges[i]} km</span>
                  </div>
                ))}
              </div>
              <details>
                <summary>Where these numbers come from</summary>
                <ul>
                  {car.vehicle.sources.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </details>
              <div className="car-actions">
                {car.isDefault ? (
                  <span className="tag is-stone" style={{ alignSelf: "center" }}>
                    Default car
                  </span>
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
          );
        })}
        </div>
        <AddCar
          openAtStart={cars.length === 0}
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
