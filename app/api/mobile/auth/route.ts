import { z } from "zod";
import { encode } from "next-auth/jwt";
import { prisma } from "@/lib/prisma";
import { handleRouteError, HttpError, json } from "@/lib/errors";
import { clientIp } from "@/lib/origin";
import { rateLimit } from "@/lib/rate-limit";

const requestSchema = z.object({ idToken: z.string().min(100).max(10_000) });

export async function POST(req: Request) {
  try {
    await rateLimit(`mobile-auth:${clientIp(req)}`, 20, 15 * 60 * 1000);
    const { idToken } = requestSchema.parse(await req.json());
    const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, {
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!response.ok) throw new HttpError(401, "Google sign-in could not be verified");
    const identity = z.object({
      sub: z.string().min(1),
      aud: z.string().min(1),
      email: z.string().email(),
      email_verified: z.union([z.literal("true"), z.literal(true)]),
      exp: z.string().optional(),
    }).parse(await response.json());
    const audiences = [
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_MOBILE_CLIENT_ID,
      process.env.GOOGLE_IOS_CLIENT_ID,
      process.env.GOOGLE_ANDROID_CLIENT_ID,
    ].filter(Boolean);
    if (!audiences.includes(identity.aud)) throw new HttpError(401, "Google client is not configured for Postrr");

    const account = await prisma.account.findUnique({
      where: { provider_providerAccountId: { provider: "google", providerAccountId: identity.sub } },
      include: { user: true },
    });
    if (!account || account.user.deletedAt || account.user.email?.toLowerCase() !== identity.email.toLowerCase()) {
      throw new HttpError(403, "This Google account is not linked to Postrr yet");
    }

    const expiresIn = 60 * 60 * 24 * 14;
    const token = await encode({
      token: {
        sub: account.user.id,
        role: account.user.role,
        username: account.user.username,
        name: account.user.name,
        picture: account.user.image,
        onboardingComplete: account.user.onboardingComplete,
      },
      secret: process.env.NEXTAUTH_SECRET!,
      salt: "postrr-mobile",
      maxAge: expiresIn,
    });
    return json({ token, expiresIn, user: {
      id: account.user.id,
      name: account.user.name,
      username: account.user.username,
      image: account.user.image,
      onboardingComplete: account.user.onboardingComplete,
    } });
  } catch (error) {
    return handleRouteError(error);
  }
}
