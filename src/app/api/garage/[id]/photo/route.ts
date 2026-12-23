import fs from "node:fs";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { deleteCarPhoto, findCarPhoto, MAX_PHOTO_BYTES, PhotoError, saveCarPhoto, TOO_BIG } from "@/lib/car-photos";
import { listGarage } from "@/lib/garage";

type Ctx = { params: Promise<{ id: string }> };

const fail = (error: string, status: number) => Response.json({ error }, { status });

/** The garage id, if the signed-in user owns that car; otherwise the response to send. */
async function ownCar({ params }: Ctx): Promise<number | Response> {
  const user = await currentUser();
  if (!user) return fail("Sign in first.", 401);
  const id = Number((await params).id);
  return listGarage(user.id).some((c) => c.id === id) ? id : fail("That car is not in your garage.", 404);
}

export async function GET(_request: Request, ctx: Ctx) {
  const id = await ownCar(ctx);
  if (id instanceof Response) return id;
  const photo = findCarPhoto(id);
  if (!photo) return fail("This car has no photo.", 404);
  return new Response(new Uint8Array(fs.readFileSync(photo.path)), {
    headers: {
      "Content-Type": photo.type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=300",
    },
  });
}

export async function POST(request: Request, ctx: Ctx) {
  const id = await ownCar(ctx);
  if (id instanceof Response) return id;
  // Turned away before reading it all in; the margin is for the multipart wrapping.
  if (Number(request.headers.get("content-length")) > MAX_PHOTO_BYTES + 64 * 1024) return fail(TOO_BIG, 413);
  const photo = (await request.formData().catch(() => null))?.get("photo");
  if (!(photo instanceof File)) return fail("Choose a photo to upload.", 400);
  if (photo.size > MAX_PHOTO_BYTES) return fail(TOO_BIG, 413);
  try {
    saveCarPhoto(id, new Uint8Array(await photo.arrayBuffer()));
  } catch (err) {
    if (err instanceof PhotoError) return fail(err.message, err.status);
    console.error(err);
    return fail("Could not save the photo. Please try again.", 500);
  }
  revalidatePath("/garage");
  return Response.json({ ok: true });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const id = await ownCar(ctx);
  if (id instanceof Response) return id;
  deleteCarPhoto(id);
  revalidatePath("/garage");
  return Response.json({ ok: true });
}
