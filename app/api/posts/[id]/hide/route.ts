import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin } from "@/lib/origin";
import { redisDel } from "@/lib/redis-cache";

const schema = z.object({
  reason: z.enum(["NOT_INTERESTED", "INAPPROPRIATE", "SPAM", "REPEATED", "OTHER"]),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const body = schema.parse(await req.json());
    const post = await prisma.post.findFirst({
      where: { id, status: "PUBLISHED", deletedAt: null },
      select: { id: true, authorId: true },
    });
    if (!post) throw new HttpError(404, "Not found");
    if (post.authorId === user.id) throw new HttpError(400, "You cannot hide your own post");
    await prisma.hiddenPost.upsert({
      where: { userId_postId: { userId: user.id, postId: id } },
      create: { userId: user.id, postId: id, reason: body.reason },
      update: { reason: body.reason },
    });
    await Promise.all(["home", "following", "popular", "reels", "jobs", "files", "stories"].map((tab) =>
      redisDel(`feed:v1:${user.id}:tab=${tab}`),
    ));
    return json({ hidden: true });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    await prisma.hiddenPost.deleteMany({ where: { userId: user.id, postId: id } });
    await Promise.all(["home", "following", "popular", "reels", "jobs", "files", "stories"].map((tab) =>
      redisDel(`feed:v1:${user.id}:tab=${tab}`),
    ));
    return json({ hidden: false });
  } catch (error) {
    return handleRouteError(error);
  }
}
