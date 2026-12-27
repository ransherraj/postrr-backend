import { z } from "zod";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { decodeCursor, encodeCursor } from "@/lib/pagination";
import { notify, notifyMentions } from "@/lib/notifications";
import { rateLimit } from "@/lib/rate-limit";
import { isBlockedEitherWay } from "@/lib/visibility";
import { addChatMessage, getChatMessagePage } from "@/lib/mongo-chat";
import { redisDel } from "@/lib/redis-cache";

const schema = z.object({
  body: z.string().min(1).max(3_000_000),
});

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const members = await prisma.$queryRaw<Array<{ userId: string; lastReadAt: Date; clearedAt: Date | null; id: string; name: string | null; username: string | null; image: string | null }>>`
      SELECT cm."userId", cm."lastReadAt", cm."clearedAt", u."id", u."name", u."username", u."image"
      FROM "ConversationMember" AS cm JOIN "User" AS u ON u."id" = cm."userId"
      WHERE cm."conversationId" = ${id} AND cm."status" = 'ACCEPTED'
    `;
    if (!members.some((member) => member.userId === user.id)) throw new HttpError(403, "Accept this group invitation before opening the conversation");
    const url = new URL(req.url);
    const older = decodeCursor(url.searchParams.get("before"));
    const newer = decodeCursor(url.searchParams.get("after"));
    const take = 40;
    const direction = older ? "before" : newer ? "after" : "before";
    const cursor = older ?? newer;
    const page = await getChatMessagePage(
      id,
      cursor ? { createdAt: new Date(cursor.createdAt), id: cursor.id } : undefined,
      direction,
      take,
      members.find((member) => member.userId === user.id)?.clearedAt,
    );
    const storedRows = page.items;
    const senderById = new Map(members.map((member) => [member.id, { id: member.id, name: member.name, username: member.username, image: member.image }]));
    const hidden = storedRows.length
      ? await prisma.messageDeletion.findMany({
          where: { conversationId: id, userId: user.id, messageId: { in: storedRows.map((row) => row._id) } },
          select: { messageId: true },
        })
      : [];
    const hiddenIds = new Set(hidden.map((row) => row.messageId));
    const rows = storedRows
      .filter((row) => !hiddenIds.has(row._id))
      .map((row) => ({ ...row, id: row._id, sender: senderById.get(row.senderId) ?? null }));
    const reactions = rows.length
      ? await prisma.messageReaction.findMany({
          where: { conversationId: id, messageId: { in: rows.map((row) => row.id) } },
          select: { messageId: true, userId: true, emoji: true },
        })
      : [];
    const reactionsByMessage = new Map<string, Array<{ userId: string; emoji: string }>>();
    for (const reaction of reactions) {
      const items = reactionsByMessage.get(reaction.messageId) ?? [];
      items.push({ userId: reaction.userId, emoji: reaction.emoji });
      reactionsByMessage.set(reaction.messageId, items);
    }
    const firstStored = storedRows[0];
    const lastStored = storedRows[storedRows.length - 1];
    return json({
      items: rows.map((row) => {
        const rowReactions = reactionsByMessage.get(row.id) ?? [];
        return {
          ...row,
          deleted: Boolean(row.deletedAt),
          liked: rowReactions.some((reaction) => reaction.userId === user.id && reaction.emoji === "❤️"),
          likeCount: rowReactions.length,
          reactions: rowReactions,
          readBy: members.filter((state) => state.userId !== user.id && state.lastReadAt >= row.createdAt).map((state) => state.userId),
        };
      }),
      olderCursor: direction === "before" && page.hasMore && firstStored
        ? encodeCursor(firstStored.createdAt, firstStored._id)
        : null,
      nextCursor: lastStored ? encodeCursor(lastStored.createdAt, lastStored._id) : null,
      hasMore: page.hasMore,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    await rateLimit(`msg:${user.id}`, 60, 60_000);
    const { id } = await ctx.params;
    const convo = await prisma.conversation.findUnique({
      where: { id },
      include: { members: { where: { status: "ACCEPTED" }, include: { user: { select: { id: true, name: true, username: true, image: true } } } } },
    });
    if (!convo) throw new HttpError(404, "Not found");
    const acceptedMembers = convo.members.map((member) => ({ userId: member.userId }));
    if (!acceptedMembers.some((member) => member.userId === user.id)) throw new HttpError(403, "Accept this group invitation before opening the conversation");
    if (convo.type === "DIRECT") {
      const other = convo.members.find((m) => m.userId !== user.id);
      if (other && (await isBlockedEitherWay(user.id, other.userId))) {
        throw new HttpError(403, "Cannot message a blocked account");
      }
    }
    const body = schema.parse(await req.json());
    let parsed: { v?: number; keys?: Record<string, string>; text?: string };
    try { parsed = JSON.parse(body.body); } catch { throw new HttpError(400, "Invalid message format"); }
    if (parsed.v === 1) {
      if (!parsed.keys || acceptedMembers.some((member) => !parsed.keys?.[member.userId]) || !parsed.keys[user.id]) {
        throw new HttpError(400, "Encrypted message is missing a recipient key");
      }
    } else if (parsed.v === 2) {
      if (typeof parsed.text !== "string" || !parsed.text.trim() || parsed.text.length > 4000) {
        throw new HttpError(400, "Message text must be between 1 and 4000 characters");
      }
    } else {
      throw new HttpError(400, "Unsupported message version");
    }
    const stored = await addChatMessage(id, user.id, body.body);
    const sender = convo.members.find((member) => member.userId === user.id)?.user ?? null;
    const message = { ...stored, id: stored._id, sender };
    after(async () => {
      await Promise.all([
        prisma.conversation.update({ where: { id }, data: { updatedAt: new Date() } }),
        prisma.conversationMember.updateMany({
          where: { conversationId: id, status: "ACCEPTED" },
          data: { isArchived: false, isDeleted: false },
        }),
      ]);
      await Promise.all([
        ...acceptedMembers.map(async (member) => {
          await Promise.all([
            redisDel(`conversations:v1:${member.userId}:active`),
            redisDel(`conversations:v1:${member.userId}:archived`),
          ]);
          if (member.userId !== user.id) await notify({ userId: member.userId, actorId: user.id, type: "MESSAGE", entityId: id });
        }),
        ...(parsed.v === 2
          ? [notifyMentions({
              text: parsed.text || "",
              actorId: user.id,
              entityId: id,
              recipientIds: acceptedMembers.map((member) => member.userId),
            })]
          : []),
      ]);
    });
    return json({ ...message, nextCursor: encodeCursor(stored.createdAt, stored._id) }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
