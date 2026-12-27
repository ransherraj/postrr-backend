CREATE TABLE "HiddenPost" (
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HiddenPost_pkey" PRIMARY KEY ("userId", "postId")
);

CREATE INDEX "HiddenPost_userId_createdAt_idx" ON "HiddenPost"("userId", "createdAt" DESC);

ALTER TABLE "HiddenPost" ADD CONSTRAINT "HiddenPost_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "HiddenPost" ADD CONSTRAINT "HiddenPost_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
