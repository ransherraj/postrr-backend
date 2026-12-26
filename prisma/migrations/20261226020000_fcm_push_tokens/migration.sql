DELETE FROM "PushToken"
WHERE "token" LIKE 'ExponentPushToken[%'
   OR "token" LIKE 'ExpoPushToken[%';

ALTER TABLE "PushToken"
    ALTER COLUMN "token" TYPE VARCHAR(4096);
