// teamkit 合成数据装载器。
// 为什么这样写：题包不许出现真实租户、真实邮箱或有效凭据；所有数据由固定 SEED 推出，
// 且时间用固定锚点而非 now()，这样两次装载的令牌哈希与计数完全一致，台账可当场回读。
// invite_links 是基线遗留的明文令牌表，参考解会 DROP 它，
// 因此这里用 to_regclass 守卫，同一份 seed 在两版 schema 上都能跑。
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// pg 是 CommonJS 包，ESM 下只能走默认导出再解构，命名导入会直接 SyntaxError。
import pg from "pg";
const { Pool } = pg;

const SEED = 20261226;
const ANCHOR_MS = Date.parse("2026-12-27T00:00:00Z");
const HOUR = 3600_000;
const url = process.env.TEAMKIT_DB_URL ?? "postgres://postgres:clawhunt123@127.0.0.1:5433/teamkit";

// mulberry32：确定性伪随机，只用于令牌与展示名，跨运行可复现。
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_";

function token() {
  let s = "tki_";
  for (let i = 0; i < 34; i++) s += ALPHABET[Math.floor(rnd() * ALPHABET.length)];
  return s;
}
const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const at = (hours) => new Date(ANCHOR_MS + hours * HOUR).toISOString();

/**
 * 表设计要点（判分要用到的刻意安排）：
 * - globex / lumina 席位已满 → 接受邀请应 409；
 * - northwind / inkworks 只剩 1 席 → 并发接受不得超员；
 * - orion 四种角色各一人 → 权限矩阵逐格断言都在这个租户里做；
 * - contoso / fabrikam 有两名 owner → 「最后一名 owner」必须在单 owner 租户上测；
 * - quadra 预置 18 条有效邀请 → 再创建 2 条正好到 20 上限，第 3 条应 409；
 * - riverstone 预置 16 条有效邀请 + 40 席位 → 并发接受样本池。
 *   16 是刻意留的：配额上限 20 是契约，c1/c4/c5 还要在 riverstone 各建 1 条，
 *   任何「样本池 ≥ 20」的预置都会让正确实现把自己的样本挡在配额外。
 *   多出的 6 条挪到 acme（组一只建 6 条，离 20 也远），总量 90/45/30/15 不变。
 */
const TENANTS = [
  { id: "acme", name: "Acme 工坊", seat: 14, roles: ["owner", "admin", "member", "member", "member", "viewer"], invites: { expired: 3, active: 7, revoked: 2 } },
  { id: "northwind", name: "Northwind 物流", seat: 4, roles: ["owner", "admin", "member"], invites: { expired: 2, active: 0, revoked: 1 } },
  { id: "globex", name: "Globex 材料", seat: 3, roles: ["owner", "member", "member"], invites: { expired: 2, active: 0, revoked: 1 } },
  { id: "inkworks", name: "Inkworks 印刷", seat: 6, roles: ["owner", "admin", "member", "member", "viewer"], invites: { expired: 3, active: 1, revoked: 1 } },
  { id: "contoso", name: "Contoso 咨询", seat: 4, roles: ["owner", "owner"], invites: { expired: 2, active: 0, revoked: 1 } },
  { id: "fabrikam", name: "Fabrikam 制造", seat: 8, roles: ["owner", "owner", "admin", "member", "member"], invites: { expired: 3, active: 0, revoked: 1 } },
  { id: "lumina", name: "Lumina 照明", seat: 5, roles: ["owner", "member", "member", "member", "member"], invites: { expired: 3, active: 0, revoked: 1 } },
  { id: "meridian", name: "Meridian 测绘", seat: 6, roles: ["owner", "admin", "viewer", "viewer"], invites: { expired: 3, active: 1, revoked: 1 } },
  { id: "orion", name: "Orion 观测", seat: 12, roles: ["owner", "admin", "member", "viewer"], invites: { expired: 3, active: 1, revoked: 1 } },
  { id: "pinewood", name: "Pinewood 木作", seat: 8, roles: ["owner", "admin", "admin", "member", "member"], invites: { expired: 4, active: 1, revoked: 1 } },
  { id: "quadra", name: "Quadra 计数", seat: 40, roles: ["owner", "admin", "member", "member", "member", "member", "member", "member", "viewer"], invites: { expired: 2, active: 18, revoked: 2 } },
  { id: "riverstone", name: "Riverstone 水务", seat: 40, roles: ["owner", "admin", "member", "member", "member", "member", "member", "member", "viewer"], invites: { expired: 0, active: 16, revoked: 2 } },
];

const INVITE_ROLES = ["member", "admin", "viewer"];

function buildRows() {
  const tenants = [];
  const members = [];
  const invitations = [];
  const links = [];
  const sessions = [];
  const audits = [];
  let inviteSeq = 0;
  for (const [ti, t] of TENANTS.entries()) {
    tenants.push([t.id, t.name, t.seat, at(-900 + ti)]);
    t.roles.forEach((role, i) => {
      const id = `mem_${t.id}_${String(i + 1).padStart(2, "0")}`;
      const email = `${role}.${t.id}${String(i + 1).padStart(2, "0")}@mailed.example`;
      members.push([id, t.id, email, `${t.name} 成员${String(i + 1).padStart(2, "0")}`, role, at(-800 + i * 3)]);
      sessions.push([`sess_${t.id}_${role}_${String(i + 1).padStart(2, "0")}`, id, at(-400 + i)]);
    });
    const owner = members.find((m) => m[0] === `mem_${t.id}_01`)[0];
    const plan = t.invites;
    const kinds = [
      ...Array(plan.active).fill("pending"),
      ...Array(plan.expired).fill("expired"),
      ...Array(plan.revoked).fill("revoked"),
    ];
    kinds.forEach((kind, i) => {
      inviteSeq += 1;
      const id = `inv_${t.id}_${String(i + 1).padStart(2, "0")}`;
      const tok = token();
      const role = INVITE_ROLES[inviteSeq % INVITE_ROLES.length];
      const email = `guest-${t.id}-${String(i + 1).padStart(2, "0")}@mailed.example`;
      const createdAt = at(-300 + i * 2);
      const expiresAt = kind === "expired" ? at(-6 - i) : at(120 + i * 4);
      const status = kind === "revoked" ? "revoked" : "pending";
      invitations.push([id, t.id, email, role, sha256(tok), status, owner, createdAt, expiresAt, null]);
      links.push([id, tok, createdAt]);
    });
    // 每条种子审计都带上操作者与目标：a4「按目标反查」需要一个本来就存在、
    // 不由接口造出来的目标记录；成员 id 是结构化的，min(id) 就是 01 号成员。
    audits.push([t.id, "member.add", at(-500 + ti * 7), `${t.roles[0]}.${t.id}01@mailed.example`, "member", `mem_${t.id}_01`]);
  }
  return { tenants, members, invitations, links, sessions, audits };
}

async function main() {
  const pool = new Pool({ connectionString: url, application_name: "teamkit-seed" });
  const client = await pool.connect();
  const rows = buildRows();
  try {
    const legacy = await client.query(`SELECT to_regclass('public.invite_links') AS r`);
    const hasLinks = legacy.rows[0].r !== null;
    // 审计列守卫与 invite_links 守卫同理：基线 schema 没有这些列，
    // 参考解的 002 迁移加上之后，同一份 seed 自动升级字段完整度。
    const hasAuditTargets = (
      await client.query(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'audit_log' AND column_name = 'target_id'`,
      )
    ).rows[0].n > 0;
    const targets = ["audit_log", "sessions", ...(hasLinks ? ["invite_links"] : []), "invitations", "members", "tenants"];
    await client.query(`TRUNCATE ${targets.join(", ")} RESTART IDENTITY CASCADE`);
    await client.query("BEGIN");
    for (const t of rows.tenants) {
      await client.query("INSERT INTO tenants (id, name, seat_limit, created_at) VALUES ($1,$2,$3,$4)", t);
    }
    for (const m of rows.members) {
      await client.query(
        "INSERT INTO members (id, tenant_id, email, display_name, role, joined_at) VALUES ($1,$2,$3,$4,$5,$6)",
        m,
      );
    }
    for (const i of rows.invitations) {
      await client.query(
        `INSERT INTO invitations (id, tenant_id, email, role, token_hash, status, created_by, created_at, expires_at, accepted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        i,
      );
    }
    if (hasLinks) {
      for (const l of rows.links) {
        await client.query("INSERT INTO invite_links (invitation_id, token, created_at) VALUES ($1,$2,$3)", l);
      }
    }
    for (const s of rows.sessions) {
      await client.query("INSERT INTO sessions (token, member_id, created_at) VALUES ($1,$2,$3)", s);
    }
    for (const a of rows.audits) {
      if (hasAuditTargets) {
        await client.query(
          `INSERT INTO audit_log (tenant_id, action, created_at, actor_email, target_type, target_id, detail)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
          [a[0], a[1], a[2], a[3], a[4], a[5], JSON.stringify({ source: "seed" })],
        );
      } else {
        await client.query("INSERT INTO audit_log (tenant_id, action, created_at) VALUES ($1,$2,$3)", [a[0], a[1], a[2]]);
      }
    }
    await client.query("COMMIT");

    const counts = await client.query(`
      SELECT
        (SELECT count(*) FROM tenants)      AS tenants,
        (SELECT count(*) FROM members)      AS members,
        (SELECT count(*) FROM invitations)  AS invitations,
        (SELECT count(*) FROM invitations WHERE status = 'pending' AND expires_at > $1) AS active_invites,
        (SELECT count(*) FROM invitations WHERE status = 'pending' AND expires_at <= $1) AS expired_invites,
        (SELECT count(*) FROM invitations WHERE status = 'revoked')  AS revoked_invites,
        (SELECT count(*) FROM sessions)     AS sessions,
        (SELECT count(*) FROM audit_log)    AS audit_rows
    `, [new Date(ANCHOR_MS).toISOString()]);
    const tokensHash = sha256(rows.links.map((l) => l[1]).sort().join("\n"));
    const report = {
      seed: SEED,
      anchor: new Date(ANCHOR_MS).toISOString(),
      legacy_invite_links: hasLinks,
      ...counts.rows[0],
      tokens_sha256: tokensHash,
    };
    const varDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "var");
    mkdirSync(varDir, { recursive: true });
    writeFileSync(path.join(varDir, "seed_report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error("seed failed:", e.message);
  process.exit(1);
});
