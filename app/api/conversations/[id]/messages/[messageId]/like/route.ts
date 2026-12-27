import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { rateLimit } from "@/lib/rate-limit";
import { getChatMessage } from "@/lib/mongo-chat";

const schema = z.object({ emoji: z.enum(["❤️", "😂", "😢", "🎉", "😍", "👍"]).default("❤️") });

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string; messageId: string }> },
) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { emoji } = schema.parse(await req.json().catch(() => ({})));
    await rateLimit(`message-like:${user.id}`, 120, 60_000);
    const { id: conversationId, messageId } = await ctx.params;
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: user.id } },
      select: { status: true },
    });
    if (member?.status !== "ACCEPTED") throw new HttpError(403, "Accept this group invitation before reacting");
    if (!(await getChatMessage(conversationId, messageId))) throw new HttpError(404, "Message not found");

    const key = { conversationId_messageId_userId: { conversationId, messageId, userId: user.id } };
    const existing = await prisma.messageReaction.findUnique({ where: key });
    if (existing?.emoji === emoji) {
      await prisma.messageReaction.delete({ where: key });
    } else if (existing) {
      await prisma.messageReaction.update({ where: key, data: { emoji } });
    } else {
      await prisma.messageReaction.create({ data: { conversationId, messageId, userId: user.id, emoji } });
    }
    const reactions = await prisma.messageReaction.findMany({
      where: { conversationId, messageId },
      select: { userId: true, emoji: true },
    });
    return json({
      liked: reactions.some((reaction) => reaction.userId === user.id && reaction.emoji === "❤️"),
      likeCount: reactions.length,
      reactions,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
