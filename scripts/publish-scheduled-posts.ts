import { prisma } from "@/lib/prisma";
import { notifyMentions, notifyPostFollowers } from "@/lib/notifications";

async function publishDuePosts() {
  const now = new Date();
  const duePosts = await prisma.post.findMany({
    where: {
      status: "SCHEDULED",
      scheduledAt: { lte: now },
      deletedAt: null,
    },
    orderBy: { scheduledAt: "asc" },
    take: 100,
    select: { id: true, authorId: true, caption: true },
  });

  let publishedCount = 0;
  for (const post of duePosts) {
    const published = await prisma.post.updateMany({
      where: { id: post.id, status: "SCHEDULED", scheduledAt: { lte: now } },
      data: { status: "PUBLISHED" },
    });
    if (published.count !== 1) continue;
    publishedCount += 1;
    await Promise.all([
      notifyPostFollowers(post.authorId, post.id),
      notifyMentions({ text: post.caption, actorId: post.authorId, entityId: post.id }),
    ]);
  }
  console.info(`Scheduled publisher completed: ${publishedCount} post(s) published.`);
}

publishDuePosts()
  .catch((error: unknown) => {
    console.error("Could not publish scheduled posts", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
