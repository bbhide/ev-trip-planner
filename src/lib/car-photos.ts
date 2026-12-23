import fs from "node:fs";
import path from "node:path";
import { DB_PATH } from "./db";

/**
 * Owners' photos of their own cars, kept on disk beside the database as
 * car-photos/<garageId>.<ext>. Callers check that the car is the user's.
 */

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
type Ext = keyof typeof TYPES;

/** An error whose message is written for the user. */
export class PhotoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const TOO_BIG = "That photo is over 5 MB. Choose a smaller one.";

const folder = () => path.join(path.dirname(DB_PATH), "car-photos");
const file = (garageId: number, ext: Ext) => path.join(folder(), `${Math.trunc(garageId)}.${ext}`);

/** Decided by the first bytes: the name and claimed type come from the browser. */
function sniff(bytes: Uint8Array): Ext | null {
  const starts = (signature: number[], at = 0) => signature.every((b, i) => bytes[at + i] === b);
  if (starts([0xff, 0xd8, 0xff])) return "jpg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  // "RIFF" <size> "WEBP"
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  return null;
}

export function findCarPhoto(garageId: number): { path: string; type: string; version: number } | null {
  for (const ext of Object.keys(TYPES) as Ext[]) {
    const found = fs.statSync(file(garageId, ext), { throwIfNoEntry: false });
    if (found) return { path: file(garageId, ext), type: TYPES[ext], version: Math.round(found.mtimeMs) };
  }
  return null;
}

export function deleteCarPhoto(garageId: number): void {
  for (const ext of Object.keys(TYPES) as Ext[]) fs.rmSync(file(garageId, ext), { force: true });
}

/** Stores the photo, replacing any earlier one for this car. */
export function saveCarPhoto(garageId: number, bytes: Uint8Array): void {
  if (bytes.length > MAX_PHOTO_BYTES) throw new PhotoError(TOO_BIG, 413);
  const ext = sniff(bytes);
  if (!ext) throw new PhotoError("Choose a JPEG, PNG or WebP photo.", 415);
  fs.mkdirSync(folder(), { recursive: true });
  deleteCarPhoto(garageId);
  fs.writeFileSync(file(garageId, ext), bytes);
}
