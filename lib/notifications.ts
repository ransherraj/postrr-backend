import { prisma } from "@/lib/prisma";
import { isRestrictedBy } from "@/lib/visibility";
import type { NotificationType } from "@prisma/client";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";

const pushCopy: Record<NotificationType, { title: string; body: string }> = {
  LIKE: { title: "New like", body: "Someone liked your post." },
  COMMENT: { title: "New comment", body: "Someone commented on your post." },
  FOLLOW: { title: "New follower", body: "Someone started following you." },
  FOLLOW_REQUEST: { title: "Follow request", body: "Someone requested to follow you." },
  GROUP_INVITE: { title: "Group invitation", body: "You have a new group invitation." },
  MESSAGE: { title: "New message", body: "You received a new message." },
  CALL: { title: "Incoming call", body: "Someone is calling you on Postrr." },
  MENTION: { title: "You were mentioned", body: "Someone mentioned you on Postrr." },
  POST: { title: "New post", body: "Someone you follow shared a post." },
  REPORT: { title: "Postrr update", body: "You have a new notification." },
  SYSTEM: { title: "Postrr update", body: "You have a new notification." },
};

type PushTarget = { id: string; token: string };

function getFirebaseMessaging() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("Firebase Admin requires FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY.");
  }

  const appName = "postrr-notifications";
  const app = getApps().find((candidate) => candidate.name === appName)
    ?? initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) }, appName);
  return getMessaging(app);
}

async function sendPush(
  tokens: PushTarget[],
  type: NotificationType,
  entityId?: string,
  notificationId?: string,
  payload?: Record<string, string>,
) {
  const messaging = getFirebaseMessaging();
  for (let offset = 0; offset < tokens.length; offset += 500) {
    const batch = tokens.slice(offset, offset + 500);
    const result = await messaging.sendEachForMulticast({
      tokens: batch.map(({ token }) => token),
      notification: pushCopy[type],
      android: {
        priority: "high",
        notification: { channelId: type === "CALL" ? "postrr-calls" : "postrr-alerts", sound: "default" },
      },
      data: {
        type,
        ...(entityId ? { entityId } : {}),
        ...(notificationId ? { notificationId } : {}),
        ...payload,
      },
    });
    const staleIds = result.responses
      .flatMap((response, index) =>
        !response.success &&
        (response.error?.code === "messaging/registration-token-not-registered" ||
          response.error?.code === "messaging/invalid-registration-token")
          ? [batch[index].id]
          : [],
      );
    if (staleIds.length) {
      await prisma.pushToken.deleteMany({ where: { id: { in: staleIds } } });
    }
    result.responses.forEach((response, index) => {
      if (!response.success) {
        console.error("Firebase push delivery failed", response.error?.code ?? "unknown", batch[index]?.id);
      }
    });
  }
}

export async function notify(input: {
  userId: string;
  actorId?: string | null;
  type: NotificationType;
  entityId?: string;
  payload?: Record<string, string>;
}) {
  if (input.userId === input.actorId) return;
  if (input.actorId && (await isRestrictedBy(input.userId, input.actorId))) return;

  const recipient = await prisma.user.findUnique({
    where: { id: input.userId },
    select: {
      notifyLikes: true,
      notifyComments: true,
      notifyFollows: true,
      notifyMessages: true,
      notifyPosts: true,
    },
  });
  if (!recipient) return;
  if (input.type === "LIKE" && !recipient.notifyLikes) return;
  if (input.type === "COMMENT" && !recipient.notifyComments) return;
  if ((input.type === "FOLLOW" || input.type === "FOLLOW_REQUEST") && !recipient.notifyFollows) return;
  if (input.type === "MESSAGE" && !recipient.notifyMessages) return;
  if (input.type === "POST" && !recipient.notifyPosts) return;

  const notification = await prisma.notification.create({
    data: {
      userId: input.userId,
      actorId: input.actorId ?? null,
      type: input.type,
      entityId: input.entityId,
      payload: input.payload,
    },
  });
  try {
    const tokens = await prisma.pushToken.findMany({ where: { userId: input.userId }, select: { id: true, token: true } });
    await sendPush(tokens, input.type, input.entityId, notification.id, input.payload);
  } catch (error: unknown) {
    console.error("Could not deliver push notification", error);
  }
}

export async function notifyPostFollowers(authorId: string, postId: string) {
  const followerRows = await prisma.follow.findMany({
    where: { followingId: authorId },
    select: { followerId: true },
  });
  if (!followerRows.length) return;
  const followerIds = [...new Set(followerRows.map((row) => row.followerId))];
  const [recipients, restrictions] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: followerIds }, deletedAt: null, notifyPosts: true },
      select: { id: true },
    }),
    prisma.restrict.findMany({
      where: { restricterId: { in: followerIds }, restrictedId: authorId },
      select: { restricterId: true },
    }),
  ]);
  const restrictedIds = new Set(restrictions.map((row) => row.restricterId));
  const recipientIds = recipients.map((recipient) => recipient.id).filter((id) => !restrictedIds.has(id));
  if (!recipientIds.length) return;

  await prisma.notification.createMany({
    data: recipientIds.map((userId) => ({ userId, actorId: authorId, type: "POST", entityId: postId })),
  });
  const tokens = await prisma.pushToken.findMany({
    where: { userId: { in: recipientIds } },
    select: { id: true, token: true },
  });
  try {
    await sendPush(tokens, "POST", postId);
  } catch (error: unknown) {
    console.error("Could not deliver post notifications", error);
  }
}

export async function notifyMentions(input: {
  text: string;
  actorId: string;
  entityId: string;
  recipientIds?: string[];
}) {
  const usernames = [...new Set(
    [...input.text.matchAll(/(?:^|[^a-zA-Z0-9_.])@([a-zA-Z0-9_]{3,24})/g)]
      .flatMap((match) => match[1] ? [match[1].toLowerCase()] : []),
  )];
  if (!usernames.length) return;

  const recipients = await prisma.user.findMany({
    where: {
      username: { in: usernames },
      deletedAt: null,
      ...(input.recipientIds ? { id: { in: input.recipientIds } } : {}),
    },
    select: { id: true },
  });
  await Promise.all(recipients.map((recipient) => notify({
    userId: recipient.id,
    actorId: input.actorId,
    type: "MENTION",
    entityId: input.entityId,
  })));
}
