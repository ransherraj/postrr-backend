import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { prisma } from "@/lib/prisma";
import { sanitizeProfileInput } from "@/lib/rbac";

const safeHttpUrl = z.string().max(200).refine(
  (value) => value === "" || value.startsWith("https://") || value.startsWith("http://"),
  "Must start with http:// or https://",
);
const socialLinksSchema = z.object({
  instagram: safeHttpUrl.optional(),
  linkedin: safeHttpUrl.optional(),
  x: safeHttpUrl.optional(),
  youtube: safeHttpUrl.optional(),
  github: safeHttpUrl.optional(),
  tiktok: safeHttpUrl.optional(),
});

const schema = z.object({
  username: z
    .string()
    .min(3)
    .max(24)
    .regex(/^[a-z0-9_]+$/),
  name: z.string().min(1).max(80),
  bio: z.string().max(280).optional(),
  location: z.string().max(120).optional(),
  website: safeHttpUrl.optional(),
  designation: z.string().max(120).optional(),
  socialLinks: socialLinksSchema.optional(),
  hobbies: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  image: z.string().max(1_400_000).regex(/^data:image\/(jpeg|png|webp);base64,/).optional(),
  role: z.unknown().optional(),
});

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const parsed = schema.parse(await req.json());
    const safe = sanitizeProfileInput(parsed) as {
      username: string;
      name: string;
      bio?: string;
    };
    let updated;
    try {
      updated = await prisma.user.update({
        where: { id: user.id },
        data: {
          username: safe.username,
          name: safe.name,
          bio: safe.bio ?? user.bio,
          location: parsed.location,
          website: parsed.website,
          designation: parsed.designation,
          socialLinks: parsed.socialLinks ? JSON.parse(JSON.stringify(parsed.socialLinks)) as Prisma.InputJsonValue : undefined,
          hobbies: parsed.hobbies,
          ...(parsed.image ? { image: parsed.image } : {}),
          onboardingComplete: true,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new HttpError(409, "Username already taken");
      }
      throw error;
    }
    return json({ ok: true, username: updated.username, role: updated.role });
  } catch (error) {
    return handleRouteError(error);
  }
}
