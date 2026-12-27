import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { callIceServers } from "@/lib/call-ice";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const participant = await prisma.callParticipant.findUnique({
      where: { callId_userId: { callId: id, userId: user.id } },
      select: { userId: true },
    });
    if (!participant) throw new HttpError(404, "Call not found");
    return json({ iceServers: callIceServers(user.id) });
  } catch (error) {
    return handleRouteError(error);
  }
}
