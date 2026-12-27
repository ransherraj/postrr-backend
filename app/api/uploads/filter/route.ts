import { z } from "zod";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { MAX_MEDIA_BYTES } from "@/lib/media";
import { rateLimit } from "@/lib/rate-limit";
import { readFullObject, writeStoredObject } from "@/lib/storage";

const schema = z.object({
  uploadId: z.string().min(1),
  filter: z.enum(["warm", "mono", "cool", "vintage"]),
});

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    await rateLimit(`media-filter:${user.id}`, 10, 60_000);
    const { uploadId, filter } = schema.parse(await req.json());
    const upload = await prisma.upload.findUnique({ where: { id: uploadId } });
    if (!upload || upload.userId !== user.id) throw new HttpError(404, "Upload not found");
    if (upload.status !== "VERIFIED" || !upload.mimeType.startsWith("image/")) {
      throw new HttpError(400, "Only verified image uploads can be filtered");
    }
    if (upload.imageFilter) throw new HttpError(409, "A filter has already been applied to this image");

    const source = await readFullObject(upload.key);
    let image = sharp(source.body, { limitInputPixels: 80_000_000 }).rotate();
    switch (filter) {
      case "warm":
        image = image.modulate({ saturation: 1.15, brightness: 1.04 }).tint({ r: 255, g: 225, b: 192 });
        break;
      case "mono":
        image = image.grayscale().modulate({ brightness: 1.05 });
        break;
      case "cool":
        image = image.modulate({ saturation: 1.08 }).tint({ r: 190, g: 220, b: 255 });
        break;
      case "vintage":
        image = image.modulate({ saturation: 0.72, brightness: 1.06 }).tint({ r: 242, g: 218, b: 177 });
        break;
    }
    const processed = await image.jpeg({ quality: 90 }).toBuffer();
    if (!processed.length || processed.length > MAX_MEDIA_BYTES) {
      throw new HttpError(400, "Filtered image exceeds the 100 MB limit");
    }
    await writeStoredObject(upload.key, processed, "image/jpeg");
    const fileName = `${(upload.fileName || "postrr-image").replace(/\.[^.]+$/, "")}.jpg`;
    const updated = await prisma.upload.update({
      where: { id: upload.id },
      data: { fileName, mimeType: "image/jpeg", size: processed.length, imageFilter: filter },
    });
    return json({ uploadId: updated.id, filter, mimeType: updated.mimeType, size: updated.size });
  } catch (error) {
    return handleRouteError(error);
  }
}
