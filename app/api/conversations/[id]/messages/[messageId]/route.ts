import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { assertSameOrigin } from "@/lib/origin";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { deleteChatMessage, getChatMessage } from "@/lib/mongo-chat";

const schema = z.object({ mode: z.enum(["ME", "EVERYONE"]) });

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string; messageId: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id: conversationId, messageId } = await ctx.params;
    const { mode } = schema.parse(await req.json());
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: user.id } },
      select: { status: true },
    });
    if (member?.status !== "ACCEPTED") throw new HttpError(403, "You are not a member of this conversation");

    if (mode === "EVERYONE") {
      const message = await getChatMessage(conversationId, messageId);
      if (!message) throw new HttpError(404, "Message not found");
      if (message.senderId !== user.id) throw new HttpError(403, "You can only delete your own message for everyone");
      const result = await deleteChatMessage(conversationId, messageId, new Date());
      if (!result.modifiedCount) throw new HttpError(409, "Message was already deleted");
      await prisma.messageReaction.deleteMany({ where: { conversationId, messageId } });
      return json({ deletedForEveryone: true });
    }

    await prisma.messageDeletion.upsert({
      where: { conversationId_messageId_userId: { conversationId, messageId, userId: user.id } },
      create: { conversationId, messageId, userId: user.id },
      update: {},
    });
    return json({ deletedForEveryone: false });
  } catch (error) {
    return handleRouteError(error);
  }
}
