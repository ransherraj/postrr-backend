import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { redisDel } from "@/lib/redis-cache";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const membership = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: id, userId: user.id } },
      select: { status: true },
    });
    if (membership?.status !== "ACCEPTED") throw new HttpError(404, "Conversation not found");
    await prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId: id, userId: user.id } },
      data: { isDeleted: true, clearedAt: new Date(), isArchived: false, lastReadAt: new Date() },
    });
    await Promise.all([
      redisDel(`conversations:v1:${user.id}:active`),
      redisDel(`conversations:v1:${user.id}:archived`),
    ]);
    return json({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
