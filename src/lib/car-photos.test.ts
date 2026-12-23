import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ev-photos-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");

let photos: typeof import("./car-photos");
let garage: typeof import("./garage");
let db: typeof import("./db").db;
let user: number;

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

beforeAll(async () => {
  ({ db } = await import("./db"));
  photos = await import("./car-photos");
  garage = await import("./garage");
  user = Number(
    db().prepare("INSERT INTO users (email, name, password_hash) VALUES ('a@example.com', 'Asha', 'x')").run()
      .lastInsertRowid,
  );
  garage.addCar(user, { vehicleId: "mahindra-xev9s-79" });
});
afterAll(() => {
  db().close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("car photos", () => {
  it("keeps one photo per car, typed by its content", () => {
    const [car] = garage.listGarage(user);
    expect(car.hasPhoto).toBe(false);
    photos.saveCarPhoto(car.id, JPEG);
    photos.saveCarPhoto(car.id, PNG);
    expect(photos.findCarPhoto(car.id)).toMatchObject({ type: "image/png" });
    expect(fs.readdirSync(path.join(dir, "car-photos"))).toEqual([`${car.id}.png`]);
    expect(garage.listGarage(user)[0].hasPhoto).toBe(true);
  });

  it("refuses other files and large ones", () => {
    expect(() => photos.saveCarPhoto(1, new TextEncoder().encode("<svg></svg>"))).toThrow("JPEG, PNG or WebP");
    const big = new Uint8Array(photos.MAX_PHOTO_BYTES + 1);
    big.set(JPEG);
    expect(() => photos.saveCarPhoto(1, big)).toThrow("over 5 MB");
  });

  it("is deleted with the car, and only by its owner", () => {
    const [car] = garage.listGarage(user);
    garage.removeCar(user + 1, car.id);
    expect(photos.findCarPhoto(car.id)).not.toBeNull();
    garage.removeCar(user, car.id);
    expect(photos.findCarPhoto(car.id)).toBeNull();
  });
});
