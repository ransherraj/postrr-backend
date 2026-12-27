CREATE TYPE "CallType" AS ENUM ('VOICE', 'VIDEO');
CREATE TYPE "CallSessionStatus" AS ENUM ('RINGING', 'ACTIVE', 'ENDED');
CREATE TYPE "CallParticipantStatus" AS ENUM ('RINGING', 'ACCEPTED', 'DECLINED', 'LEFT');
CREATE TYPE "CallSignalType" AS ENUM ('OFFER', 'ANSWER', 'ICE');

CREATE TABLE "CallSession" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "initiatorId" TEXT NOT NULL,
    "type" "CallType" NOT NULL,
    "status" "CallSessionStatus" NOT NULL DEFAULT 'RINGING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    CONSTRAINT "CallSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CallParticipant" (
    "callId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "CallParticipantStatus" NOT NULL DEFAULT 'RINGING',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CallParticipant_pkey" PRIMARY KEY ("callId", "userId")
);

CREATE TABLE "CallSignal" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "type" "CallSignalType" NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CallSignal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CallSession_conversationId_status_createdAt_idx" ON "CallSession"("conversationId", "status", "createdAt" DESC);
CREATE INDEX "CallParticipant_userId_status_updatedAt_idx" ON "CallParticipant"("userId", "status", "updatedAt" DESC);
CREATE INDEX "CallSignal_callId_recipientId_createdAt_idx" ON "CallSignal"("callId", "recipientId", "createdAt");

ALTER TABLE "CallSession" ADD CONSTRAINT "CallSession_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CallSession" ADD CONSTRAINT "CallSession_initiatorId_fkey"
    FOREIGN KEY ("initiatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CallParticipant" ADD CONSTRAINT "CallParticipant_callId_fkey"
    FOREIGN KEY ("callId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CallParticipant" ADD CONSTRAINT "CallParticipant_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CallSignal" ADD CONSTRAINT "CallSignal_callId_fkey"
    FOREIGN KEY ("callId") REFERENCES "CallSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CallSignal" ADD CONSTRAINT "CallSignal_senderId_fkey"
    FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CallSignal" ADD CONSTRAINT "CallSignal_recipientId_fkey"
    FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
