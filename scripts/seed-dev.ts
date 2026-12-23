/**
 * Creates a local development account with an XEV 9S in its garage.
 * For local testing only: never run against a real deployment. Stop the dev
 * server first, so two processes are not writing the database at once.
 *
 *   npx tsx scripts/seed-dev.ts
 */
import { hashPassword } from "../src/lib/auth";
import { db } from "../src/lib/db";
import { addCar } from "../src/lib/garage";

export const DEV_USER = {
  name: "Dev Driver",
  email: "dev@charge-yatra.test",
  password: "local-dev-only-2026",
};

/**
 * A second local account, created through the signup form when testing what
 * someone else sees on a shared plan. The phone number is a made-up sample.
 */
export const DEV_VISITOR = {
  name: "Test Visitor",
  email: "visitor@charge-yatra.test",
  password: "local-dev-only-2026",
  phone: "98765 43210",
};

const existing = db().prepare("SELECT id FROM users WHERE email = ?").get(DEV_USER.email) as
  | { id: number }
  | undefined;
if (existing) {
  console.log(`Dev account already exists: ${DEV_USER.email}`);
} else {
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)")
    .run(DEV_USER.email, DEV_USER.name, hashPassword(DEV_USER.password));
  addCar(Number(lastInsertRowid), { vehicleId: "mahindra-xev9s-79" });
  console.log(`Created ${DEV_USER.email} (password is in scripts/seed-dev.ts)`);
}
