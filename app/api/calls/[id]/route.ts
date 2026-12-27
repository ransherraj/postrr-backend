import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";

const schema = z.object({ action: z.enum(["accept", "decline", "end"]) });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const call = await prisma.callSession.findFirst({
      where: { id, participants: { some: { userId: user.id } } },
      include: {
        participants: {
          include: { user: { select: { id: true, name: true, username: true, image: true } } },
        },
      },
    });
    if (!call) throw new HttpError(404, "Call not found");
    return json({ call });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const { action } = schema.parse(await req.json());
    const membership = await prisma.callParticipant.findUnique({
      where: { callId_userId: { callId: id, userId: user.id } },
      include: { call: { select: { status: true } } },
    });
    if (!membership) throw new HttpError(404, "Call not found");
    if (action === "end") {
      await prisma.callSession.update({
        where: { id },
        data: {
          status: "ENDED",
          endedAt: new Date(),
          participants: { updateMany: { where: { status: { in: ["RINGING", "ACCEPTED"] } }, data: { status: "LEFT" } } },
        },
      });
    } else {
      if (membership.call.status === "ENDED" || membership.status !== "RINGING") {
        throw new HttpError(409, "This call is no longer ringing");
      }
      const nextStatus = action === "accept" ? "ACCEPTED" : "DECLINED";
      await prisma.$transaction(async (tx) => {
        await tx.callParticipant.update({
          where: { callId_userId: { callId: id, userId: user.id } },
          data: { status: nextStatus },
        });
        if (action === "accept") {
          await tx.callSession.updateMany({
            where: { id, answeredAt: null },
            data: { status: "ACTIVE", answeredAt: new Date() },
          });
        } else {
          const remaining = await tx.callParticipant.count({ where: { callId: id, status: "RINGING" } });
          const accepted = await tx.callParticipant.count({ where: { callId: id, status: "ACCEPTED" } });
          if (remaining === 0 && accepted === 1) {
            await tx.callSession.update({
              where: { id },
              data: {
                status: "ENDED",
                endedAt: new Date(),
                participants: { updateMany: { where: { status: "ACCEPTED" }, data: { status: "LEFT" } } },
              },
            });
          }
        }
      });
    }
    return json({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
