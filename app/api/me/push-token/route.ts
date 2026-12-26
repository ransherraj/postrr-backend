import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { assertSameOrigin } from "@/lib/origin";
import { handleRouteError, json } from "@/lib/errors";

const schema = z.object({
  token: z.string().min(20).max(255).regex(/^(Exponent|Expo)PushToken\[[^\]]+\]$/),
});

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { token } = schema.parse(await req.json());
    await prisma.pushToken.upsert({
      where: { token },
      create: { userId: user.id, token },
      update: { userId: user.id },
    });
    return json({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { token } = schema.parse(await req.json());
    await prisma.pushToken.deleteMany({ where: { userId: user.id, token } });
    return json({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
