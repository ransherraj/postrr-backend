import { z } from "zod";
import { encode } from "next-auth/jwt";
import { prisma } from "@/lib/prisma";
import { handleRouteError, HttpError, json } from "@/lib/errors";
import { clientIp } from "@/lib/origin";
import { rateLimit } from "@/lib/rate-limit";

const requestSchema = z.object({ idToken: z.string().min(100).max(10_000) });

function slugFromEmail(email: string) {
  const base = email.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]/g, "") || "member";
  return `${base.slice(0, 18)}${Math.floor(Math.random() * 9000 + 1000)}`;
}

async function generateUniqueUsername(email: string) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = slugFromEmail(email);
    const clash = await prisma.user.findUnique({ where: { username: candidate }, select: { id: true } });
    if (!clash) return candidate;
  }
  return `user${Date.now().toString(36).slice(-8)}`;
}

export async function POST(req: Request) {
  try {
    if (!process.env.NEXTAUTH_SECRET) {
      throw new HttpError(500, "NEXTAUTH_SECRET is not configured on the server");
    }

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
      name: z.string().max(120).optional(),
      picture: z.string().url().max(500).optional(),
      exp: z.string().optional(),
    }).parse(await response.json());

    const audiences = [
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_MOBILE_CLIENT_ID,
      process.env.GOOGLE_IOS_CLIENT_ID,
      process.env.GOOGLE_ANDROID_CLIENT_ID,
    ].filter(Boolean);
    if (!audiences.includes(identity.aud)) {
      throw new HttpError(401, "Google client is not configured for Postrr");
    }

    const email = identity.email.toLowerCase();
    const existingAccount = await prisma.account.findUnique({
      where: { provider_providerAccountId: { provider: "google", providerAccountId: identity.sub } },
      include: { user: true },
    });

    let user = existingAccount?.user ?? null;

    if (user) {
      if (user.deletedAt) throw new HttpError(403, "This account has been deactivated");
      if (user.email && user.email.toLowerCase() !== email) {
        throw new HttpError(403, "This Google account email does not match the linked Postrr user");
      }
    } else {
      const emailOwner = await prisma.user.findUnique({
        where: { email },
        include: { accounts: true },
      });

      if (emailOwner) {
        if (emailOwner.deletedAt) throw new HttpError(403, "This account has been deactivated");
        if (emailOwner.accounts.some((item) => item.provider !== "google")) {
          throw new HttpError(403, "This email is already linked to another sign-in method");
        }
        if (emailOwner.accounts.some((item) => item.provider === "google" && item.providerAccountId !== identity.sub)) {
          throw new HttpError(403, "This email is already linked to a different Google account");
        }
        await prisma.account.create({
          data: {
            userId: emailOwner.id,
            type: "oauth",
            provider: "google",
            providerAccountId: identity.sub,
            id_token: idToken,
          },
        });
        user = emailOwner;
      } else {
        const username = await generateUniqueUsername(email);
        user = await prisma.user.create({
          data: {
            email,
            emailVerified: new Date(),
            name: identity.name?.trim() || email.split("@")[0] || "Postrr member",
            image: identity.picture ?? null,
            username,
            role: "USER",
            onboardingComplete: false,
            accounts: {
              create: {
                type: "oauth",
                provider: "google",
                providerAccountId: identity.sub,
                id_token: idToken,
              },
            },
          },
        });
      }
    }

    const expiresIn = 60 * 60 * 24 * 14;
    const safePicture = user.image && !/^data:/i.test(user.image) && user.image.length <= 512 ? user.image : undefined;
    const token = await encode({
      token: {
        sub: user.id,
        role: user.role,
        username: user.username,
        name: user.name,
        picture: safePicture,
        onboardingComplete: user.onboardingComplete,
      },
      secret: process.env.NEXTAUTH_SECRET,
      salt: "postrr-mobile",
      maxAge: expiresIn,
    });

    return json({
      token,
      expiresIn,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        image: user.image,
        onboardingComplete: user.onboardingComplete,
        bio: user.bio,
        location: user.location,
        website: user.website,
        designation: user.designation,
        socialLinks: user.socialLinks,
        hobbies: user.hobbies,
        notifyLikes: user.notifyLikes,
        notifyComments: user.notifyComments,
        notifyFollows: user.notifyFollows,
        notifyMessages: user.notifyMessages,
        notifyPosts: user.notifyPosts,
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
