import { randomUUID } from "node:crypto";
import type { Collection, Filter } from "mongodb";
import { mongoDb } from "@/lib/mongodb";

export type MongoMessage = {
  _id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
};

let collectionPromise: Promise<Collection<MongoMessage>> | undefined;
export async function messagesCollection() {
  if (!collectionPromise) {
    collectionPromise = mongoDb().then(async (db) => {
      const collection = db.collection<MongoMessage>("chat_messages");
      await Promise.all([
        collection.createIndex({ conversationId: 1, createdAt: 1, _id: 1 }),
        collection.createIndex({ conversationId: 1, senderId: 1, createdAt: -1 }),
      ]);
      return collection;
    });
  }
  return collectionPromise;
}

export async function getChatMessages(conversationId: string, after?: { createdAt: Date; id: string }, limit = 40) {
  const filter: Filter<MongoMessage> = {
    conversationId,
    deletedAt: null,
    ...(after ? { $or: [
      { createdAt: { $gt: after.createdAt } },
      { createdAt: after.createdAt, _id: { $gt: after.id } },
    ] } : {}),
  };
  return (await messagesCollection()).find(filter).sort({ createdAt: 1, _id: 1 }).limit(limit).toArray();
}

export async function getChatMessagePage(
  conversationId: string,
  cursor?: { createdAt: Date; id: string },
  direction: "before" | "after" = "after",
  limit = 40,
  since?: Date | null,
) {
  const filter: Filter<MongoMessage> = { conversationId };
  if (since) filter.createdAt = { $gt: since };
  if (cursor) {
    const cursorCondition = direction === "before"
      ? [
          { createdAt: { $lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
        ]
      : [
          { createdAt: { $gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, _id: { $gt: cursor.id } },
        ];
    if (since) filter.$and = [{ $or: cursorCondition }];
    else filter.$or = cursorCondition;
  }
  const ascending = direction === "after";
  const rows = await (await messagesCollection())
    .find(filter)
    .sort({ createdAt: ascending ? 1 : -1, _id: ascending ? 1 : -1 })
    .limit(limit + 1)
    .toArray();
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  if (!ascending) page.reverse();
  return { items: page, hasMore };
}

export async function getChatMessage(conversationId: string, messageId: string) {
  return (await messagesCollection()).findOne({ _id: messageId, conversationId, deletedAt: null });
}

export async function deleteChatMessage(conversationId: string, messageId: string, deletedAt: Date) {
  return (await messagesCollection()).updateOne(
    { _id: messageId, conversationId, deletedAt: null },
    { $set: { body: JSON.stringify({ v: 2, text: "This message was deleted" }), deletedAt } },
  );
}

export async function addChatMessage(conversationId: string, senderId: string, body: string) {
  const message: MongoMessage = { _id: randomUUID(), conversationId, senderId, body, createdAt: new Date(), deletedAt: null };
  await (await messagesCollection()).insertOne(message);
  return message;
}

export async function countUnreadMessages(conversationId: string, userId: string, after: Date) {
  return (await messagesCollection()).countDocuments({ conversationId, senderId: { $ne: userId }, deletedAt: null, createdAt: { $gt: after } });
}

export async function lastChatMessage(conversationId: string) {
  return (await messagesCollection()).findOne({ conversationId, deletedAt: null }, { sort: { createdAt: -1, _id: -1 } });
}

export async function chatSummaries(rows: Array<{ conversationId: string; lastReadAt: Date }>, userId: string) {
  if (!rows.length) return new Map<string, { lastMessage: MongoMessage; unread: number }>();
  const branches = rows.map((row) => ({ case: { $eq: ["$conversationId", row.conversationId] }, then: row.lastReadAt }));
  const summaries = await (await messagesCollection()).aggregate<{ _id: string; last: MongoMessage; unread: number }>([
    { $match: { conversationId: { $in: rows.map((row) => row.conversationId) }, deletedAt: null } },
    { $set: { readAt: { $switch: { branches, default: new Date(0) } } } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $group: { _id: "$conversationId", last: { $first: "$$ROOT" }, unread: { $sum: { $cond: [{ $and: [{ $gt: ["$createdAt", "$readAt"] }, { $ne: ["$senderId", userId] }] }, 1, 0] } } } },
  ]).toArray();
  return new Map(summaries.map((item) => [item._id, { lastMessage: item.last, unread: item.unread }]));
}
