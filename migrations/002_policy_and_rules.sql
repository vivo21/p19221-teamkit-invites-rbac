-- 002_policy_and_rules.sql —— 参考解 B 的 schema 层。
-- 与参考解 A 的对照点（两套都正确，机制刻意不同）：
--   A：审计防改删用 TRIGGER 报错；权限用代码里的常量矩阵。
--   B：审计防改删用 RULE 改写为空操作；权限由 role_permissions 表驱动，
--      服务端每次按表判定（改角色权限=发数据变更，不必发版）。

DROP TABLE IF EXISTS invite_links;

ALTER TABLE audit_log
  ADD COLUMN actor_id text,
  ADD COLUMN actor_email text,
  ADD COLUMN target_type text,
  ADD COLUMN target_id text,
  ADD COLUMN detail jsonb;

CREATE INDEX audit_log_target_idx ON audit_log (tenant_id, target_id, id DESC);

-- RULE 路线：UPDATE/DELETE 被改写为「什么都不做」，语句不报错但零行生效。
-- 审计 API 本来就没有改删入口，RULE 是把「没有入口」升级成「数据库里做不到」。
CREATE RULE audit_no_update AS ON UPDATE TO audit_log DO INSTEAD NOTHING;
CREATE RULE audit_no_delete AS ON DELETE TO audit_log DO INSTEAD NOTHING;

-- 权限策略表：六动作 × 四角色的授权集，一行一条（与 TASK §3.4 矩阵同源）。
CREATE TABLE role_permissions (
  role   text NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  action text NOT NULL CHECK (action IN ('member.list','audit.list','invitation.create','invitation.revoke','member.change_role','member.remove')),
  PRIMARY KEY (role, action)
);

INSERT INTO role_permissions (role, action) VALUES
  ('owner', 'member.list'), ('owner', 'audit.list'), ('owner', 'invitation.create'),
  ('owner', 'invitation.revoke'), ('owner', 'member.change_role'), ('owner', 'member.remove'),
  ('admin', 'member.list'), ('admin', 'audit.list'), ('admin', 'invitation.create'),
  ('admin', 'invitation.revoke'), ('admin', 'member.change_role'), ('admin', 'member.remove'),
  ('member', 'member.list'), ('member', 'audit.list'),
  ('viewer', 'member.list'), ('viewer', 'audit.list');
