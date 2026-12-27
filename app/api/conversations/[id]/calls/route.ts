import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { notify } from "@/lib/notifications";
import { redisDel } from "@/lib/redis-cache";

const createSchema = z.object({ type: z.enum(["VOICE", "VIDEO"]) });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id: conversationId } = await ctx.params;
    if (new URL(_req.url).searchParams.get("history") === "1") {
      const membership = await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: user.id } },
        select: { status: true },
      });
      if (membership?.status !== "ACCEPTED") throw new HttpError(404, "Conversation not found");
      const expiredCalls = await prisma.callSession.findMany({
        where: { conversationId, status: "RINGING", createdAt: { lt: new Date(Date.now() - 5 * 60_000) } },
        select: { id: true },
      });
      if (expiredCalls.length) {
        const callIds = expiredCalls.map((call) => call.id);
        const endedAt = new Date();
        await prisma.$transaction([
          prisma.callSession.updateMany({
            where: { id: { in: callIds }, status: "RINGING" },
            data: { status: "ENDED", endedAt },
          }),
          prisma.callParticipant.updateMany({
            where: { callId: { in: callIds }, status: "RINGING" },
            data: { status: "LEFT" },
          }),
        ]);
      }
      const calls = await prisma.callSession.findMany({
        where: { conversationId, participants: { some: { userId: user.id } } },
        select: {
          id: true,
          type: true,
          status: true,
          initiatorId: true,
          createdAt: true,
          answeredAt: true,
          endedAt: true,
          participants: { select: { userId: true, status: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
      return json({ calls: calls.reverse() });
    }
    const call = await prisma.callSession.findFirst({
      where: {
        conversationId,
        OR: [
          { status: "ACTIVE" },
          { status: "RINGING", createdAt: { gte: new Date(Date.now() - 5 * 60_000) } },
        ],
        participants: { some: { userId: user.id, status: { in: ["RINGING", "ACCEPTED"] } } },
      },
      include: {
        participants: {
          include: { user: { select: { id: true, name: true, username: true, image: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return json({ call });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id: conversationId } = await ctx.params;
    const { type } = createSchema.parse(await req.json());
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: { where: { status: "ACCEPTED" }, select: { userId: true } } },
    });
    if (!conversation?.members.some((member) => member.userId === user.id)) {
      throw new HttpError(404, "Conversation not found");
    }
    if (conversation.members.length < 2) throw new HttpError(400, "A call needs at least one other member");
    const active = await prisma.callSession.findFirst({
      where: {
        conversationId,
        OR: [
          { status: "ACTIVE" },
          { status: "RINGING", createdAt: { gte: new Date(Date.now() - 5 * 60_000) } },
        ],
      },
      select: { id: true },
    });
    if (active) throw new HttpError(409, "There is already an active call in this conversation");
    const call = await prisma.callSession.create({
      data: {
        conversationId,
        initiatorId: user.id,
        type,
        participants: {
          create: conversation.members.map((member) => ({
            userId: member.userId,
            status: member.userId === user.id ? "ACCEPTED" : "RINGING",
          })),
        },
      },
      include: {
        participants: {
          include: { user: { select: { id: true, name: true, username: true, image: true } } },
        },
      },
    });
    await prisma.conversationMember.updateMany({
      where: { conversationId, status: "ACCEPTED" },
      data: { isDeleted: false, isArchived: false },
    });
    await Promise.all(conversation.members.flatMap((member) => [
      redisDel(`conversations:v1:${member.userId}:active`),
      redisDel(`conversations:v1:${member.userId}:archived`),
    ]));
    await Promise.all(conversation.members
      .filter((member) => member.userId !== user.id)
      .map((member) => notify({
        userId: member.userId,
        actorId: user.id,
        type: "CALL",
        entityId: conversationId,
        payload: { kind: "CALL", callId: call.id, callType: type },
      })));
    return json({ call }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
