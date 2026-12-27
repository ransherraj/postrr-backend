import { createHmac } from "node:crypto";

export type CallIceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

export function callIceServers(userId: string): CallIceServer[] {
  const servers: CallIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
  const urls = process.env.TURN_URLS?.split(",").map((url) => url.trim()).filter(Boolean) ?? [];
  if (!urls.length) return servers;

  const secret = process.env.TURN_SHARED_SECRET;
  if (!secret) throw new Error("TURN_SHARED_SECRET is required when TURN_URLS is configured.");
  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
  const username = `${expiresAt}:${userId}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  servers.push({ urls, username, credential });
  return servers;
}
