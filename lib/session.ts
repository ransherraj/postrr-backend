import { getServerSession } from "next-auth";
import { headers } from "next/headers";
import { decode } from "next-auth/jwt";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/errors";
import type { Role, User } from "@prisma/client";

export async function getSessionUser() {
  const requestHeaders = await headers();
  const bearer = requestHeaders.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (bearer) {
    try {
      const token = await decode({ token: bearer, secret: process.env.NEXTAUTH_SECRET!, salt: "postrr-mobile" });
      if (token?.sub) {
        return prisma.user.findFirst({ where: { id: token.sub, deletedAt: null } });
      }
    } catch {
      return null;
    }
    return null;
  }
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;
  return prisma.user.findFirst({
    where: { id: session.user.id, deletedAt: null },
  });
}

export async function requireUser(): Promise<User> {
  const user = await getSessionUser();
  if (!user) throw new HttpError(401, "Unauthorized");
  return user;
}

export async function requireRole(...roles: Role[]) {
  const user = await requireUser();
  if (!roles.includes(user.role)) throw new HttpError(403, "Forbidden");
  return user;
}
