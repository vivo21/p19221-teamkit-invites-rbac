import { createHash, randomBytes } from "node:crypto";

/** 邀请令牌：链接里带、只在创建响应里回显一次；库里应只存哈希。 */
export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
