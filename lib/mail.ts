/**
 * 邮件桩：真实项目在这里接 SMTP/事务性邮件服务。
 * 题包按 AC 排除真实邮件通道，只保留内存收集器供本地手工验证邀请链接可用。
 */
type OutboxEntry = { to: string; link: string; at: string };
const outbox: OutboxEntry[] = [];

export function sendInviteEmail(to: string, link: string): void {
  outbox.push({ to, link, at: new Date().toISOString() });
}

export function readOutbox(): OutboxEntry[] {
  return [...outbox];
}
