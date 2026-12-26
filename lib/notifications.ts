import { prisma } from "@/lib/prisma";
import { isRestrictedBy } from "@/lib/visibility";
import type { NotificationType } from "@prisma/client";
import { z } from "zod";

const pushCopy: Record<NotificationType, { title: string; body: string }> = {
  LIKE: { title: "New like", body: "Someone liked your post." },
  COMMENT: { title: "New comment", body: "Someone commented on your post." },
  FOLLOW: { title: "New follower", body: "Someone started following you." },
  FOLLOW_REQUEST: { title: "Follow request", body: "Someone requested to follow you." },
  GROUP_INVITE: { title: "Group invitation", body: "You have a new group invitation." },
  MESSAGE: { title: "New message", body: "You received a new message." },
  REPORT: { title: "Postrr update", body: "You have a new notification." },
  SYSTEM: { title: "Postrr update", body: "You have a new notification." },
};

async function sendPush(userId: string, type: NotificationType, entityId?: string, notificationId?: string) {
  const tokens = await prisma.pushToken.findMany({ where: { userId }, select: { id: true, token: true } });
  for (let offset = 0; offset < tokens.length; offset += 100) {
    const batch = tokens.slice(offset, offset + 100);
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(batch.map(({ token }) => ({
        to: token,
        sound: "default",
        priority: "high",
        title: pushCopy[type].title,
        body: pushCopy[type].body,
        data: { type, entityId, notificationId },
      }))),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`Expo push service returned ${response.status}`);
    const result = z.object({
      data: z.array(z.object({
        status: z.string(),
        details: z.object({ error: z.string().optional(), message: z.string().optional() }).optional(),
      })),
    }).parse(await response.json());
    if (result.data.length !== batch.length) {
      throw new Error("Expo push service returned an unexpected number of tickets");
    }
    const staleIds = batch
      .filter((_, index) => result.data[index]?.details?.error === "DeviceNotRegistered")
      .map(({ id }) => id);
    if (staleIds.length) {
      await prisma.pushToken.deleteMany({ where: { id: { in: staleIds } } });
    }
    result.data.forEach((ticket, index) => {
      if (ticket.status !== "ok") {
        console.error(
          "Expo push ticket failed",
          ticket.details?.error ?? ticket.details?.message ?? "Unknown push error",
          batch[index]?.id,
        );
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
    },
  });
  if (!recipient) return;
  if (input.type === "LIKE" && !recipient.notifyLikes) return;
  if (input.type === "COMMENT" && !recipient.notifyComments) return;
  if ((input.type === "FOLLOW" || input.type === "FOLLOW_REQUEST") && !recipient.notifyFollows) return;
  if (input.type === "MESSAGE" && !recipient.notifyMessages) return;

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
    await sendPush(input.userId, input.type, input.entityId, notification.id);
  } catch (error: unknown) {
    console.error("Could not deliver push notification", error);
  }
}
