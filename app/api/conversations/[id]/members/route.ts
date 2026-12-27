import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { isBlockedEitherWay } from "@/lib/visibility";
import { notify } from "@/lib/notifications";
import { redisDel } from "@/lib/redis-cache";

const addSchema = z.object({ memberIds: z.array(z.string().min(1)).min(1).max(39) });
const removeSchema = z.object({ memberId: z.string().min(1) });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: {
        members: {
          include: {
            user: { select: { id: true, name: true, username: true, image: true } },
          },
          orderBy: { joinedAt: "asc" },
        },
      },
    });
    const viewer = conversation?.members.find((member) => member.userId === user.id && member.status === "ACCEPTED");
    if (conversation?.type !== "GROUP" || !viewer) throw new HttpError(404, "Group not found");
    const blockedIds = new Set((await prisma.block.findMany({
      where: {
        blockerId: user.id,
        blockedId: { in: conversation.members.map((member) => member.userId) },
      },
      select: { blockedId: true },
    })).map((block) => block.blockedId));
    return json({
      isAdmin: viewer.role === "ADMIN",
      members: conversation.members.map((member) => ({
        ...member.user,
        role: member.role,
        status: member.status,
        isBlockedByViewer: blockedIds.has(member.userId),
      })),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const { memberIds } = addSchema.parse(await req.json());
    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: {
        members: {
          where: { userId: user.id, status: "ACCEPTED" },
          select: { role: true },
        },
      },
    });
    if (conversation?.type !== "GROUP" || conversation.members[0]?.role !== "ADMIN") {
      throw new HttpError(403, "Only group admins can add members");
    }
    const uniqueIds = [...new Set(memberIds)].filter((memberId) => memberId !== user.id);
    const existing = await prisma.conversationMember.findMany({
      where: { conversationId: id, userId: { in: uniqueIds } },
      select: { userId: true },
    });
    const existingIds = new Set(existing.map((member) => member.userId));
    const additions = uniqueIds.filter((memberId) => !existingIds.has(memberId));
    for (const memberId of additions) {
      const target = await prisma.user.findUnique({ where: { id: memberId }, select: { id: true } });
      if (!target || await isBlockedEitherWay(user.id, memberId)) {
        throw new HttpError(400, "One or more selected users cannot be added");
      }
    }
    await prisma.conversationMember.createMany({
      data: additions.map((memberId) => ({
        conversationId: id,
        userId: memberId,
        role: "MEMBER",
        status: "PENDING",
      })),
    });
    await Promise.all(additions.map((memberId) => notify({
      userId: memberId,
      actorId: user.id,
      type: "MESSAGE",
      entityId: id,
      payload: { kind: "GROUP_INVITE" },
    })));
    await Promise.all([user.id, ...additions].flatMap((memberId) => [
      redisDel(`conversations:v1:${memberId}:active`),
      redisDel(`conversations:v1:${memberId}:archived`),
    ]));
    return json({ invited: additions });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const { memberId } = removeSchema.parse(await req.json());
    const members = await prisma.conversationMember.findMany({
      where: { conversationId: id, status: "ACCEPTED" },
      select: { userId: true, role: true },
    });
    const actor = members.find((member) => member.userId === user.id);
    const target = members.find((member) => member.userId === memberId);
    if (!actor || !target) throw new HttpError(404, "Group member not found");
    if (memberId !== user.id && actor.role !== "ADMIN") throw new HttpError(403, "Only group admins can remove members");
    if (target.role === "ADMIN" && members.filter((member) => member.role === "ADMIN").length === 1) {
      throw new HttpError(400, "Promote another admin before removing the last group admin");
    }
    await prisma.conversationMember.delete({
      where: { conversationId_userId: { conversationId: id, userId: memberId } },
    });
    await Promise.all([...new Set([user.id, memberId])].flatMap((idToClear) => [
      redisDel(`conversations:v1:${idToClear}:active`),
      redisDel(`conversations:v1:${idToClear}:archived`),
    ]));
    return json({ removed: memberId });
  } catch (error) {
    return handleRouteError(error);
  }
}
