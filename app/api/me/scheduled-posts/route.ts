import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json } from "@/lib/errors";
import { postInclude, serializePost } from "@/lib/posts";

export async function GET() {
  try {
    const user = await requireUser();
    const posts = await prisma.post.findMany({
      where: { authorId: user.id, status: "SCHEDULED", deletedAt: null },
      orderBy: { scheduledAt: "asc" },
      include: postInclude(user.id),
    });
    return json({ items: posts.map((post) => serializePost(post, user.id)) });
  } catch (error) {
    return handleRouteError(error);
  }
}
