import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { decodeCursor, encodeCursor } from "@/lib/pagination";

const createSchema = z.object({
  recipientId: z.string().min(1),
  type: z.enum(["OFFER", "ANSWER", "ICE"]),
  payload: z.record(z.string(), z.unknown()),
}).refine((value) => JSON.stringify(value.payload).length <= 100_000, "Signal payload is too large");

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const participant = await prisma.callParticipant.findUnique({
      where: { callId_userId: { callId: id, userId: user.id } },
      select: { userId: true },
    });
    if (!participant) throw new HttpError(404, "Call not found");
    const after = decodeCursor(new URL(req.url).searchParams.get("after"));
    const signals = await prisma.callSignal.findMany({
      where: {
        callId: id,
        recipientId: user.id,
        ...(after ? {
          OR: [
            { createdAt: { gt: new Date(after.createdAt) } },
            { createdAt: new Date(after.createdAt), id: { gt: after.id } },
          ],
        } : {}),
      },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    const last = signals[signals.length - 1];
    return json({ signals, nextCursor: last ? encodeCursor(last.createdAt, last.id) : null });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const { recipientId, type, payload } = createSchema.parse(await req.json());
    const call = await prisma.callSession.findFirst({
      where: {
        id,
        status: { in: ["RINGING", "ACTIVE"] },
        AND: [
          { participants: { some: { userId: user.id, status: { in: ["RINGING", "ACCEPTED"] } } } },
          { participants: { some: { userId: recipientId, status: { in: ["RINGING", "ACCEPTED"] } } } },
        ],
      },
      select: { id: true },
    });
    if (!call || recipientId === user.id) throw new HttpError(404, "Call participant not found");
    const signal = await prisma.callSignal.create({
      data: {
        callId: id,
        senderId: user.id,
        recipientId,
        type,
        payload: JSON.parse(JSON.stringify(payload)),
      },
    });
    return json({ signal }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
