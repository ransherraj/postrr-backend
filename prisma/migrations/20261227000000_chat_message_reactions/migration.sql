CREATE TABLE "MessageReaction" (
    "conversationId" TEXT NOT NULL,
    "messageId" VARCHAR(64) NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageReaction_pkey" PRIMARY KEY ("conversationId", "messageId", "userId")
);

CREATE INDEX "MessageReaction_conversationId_messageId_idx"
    ON "MessageReaction"("conversationId", "messageId");
CREATE INDEX "MessageReaction_userId_createdAt_idx"
    ON "MessageReaction"("userId", "createdAt");

ALTER TABLE "MessageReaction"
    ADD CONSTRAINT "MessageReaction_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MessageReaction"
    ADD CONSTRAINT "MessageReaction_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
