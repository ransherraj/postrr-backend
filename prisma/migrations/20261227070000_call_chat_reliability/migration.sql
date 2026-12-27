ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CALL';

ALTER TABLE "CallSession" ADD COLUMN "answeredAt" TIMESTAMP(3);

ALTER TABLE "MessageReaction"
    ADD COLUMN "emoji" TEXT NOT NULL DEFAULT '❤️';

ALTER TABLE "ConversationMember"
    ADD COLUMN "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "clearedAt" TIMESTAMP(3);

ALTER TABLE "Post" ADD COLUMN "editedAt" TIMESTAMP(3);
ALTER TABLE "Comment" ADD COLUMN "editedAt" TIMESTAMP(3);

CREATE TABLE "MessageDeletion" (
    "conversationId" TEXT NOT NULL,
    "messageId" VARCHAR(64) NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MessageDeletion_pkey" PRIMARY KEY ("conversationId", "messageId", "userId")
);

CREATE INDEX "MessageDeletion_userId_createdAt_idx"
    ON "MessageDeletion"("userId", "createdAt");

ALTER TABLE "MessageDeletion"
    ADD CONSTRAINT "MessageDeletion_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MessageDeletion"
    ADD CONSTRAINT "MessageDeletion_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
