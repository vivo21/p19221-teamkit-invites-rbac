-- 002_hardening.sql —— 参考解 A 的 schema 收口。
-- 为什么放这里：明文令牌表与被删改的审计是「数据层缺陷」，光改应用代码，
-- 旧明文仍可被写入、审计仍可被 SQL 改删；约束必须在库里立起来。

-- 1) 邀请链接要能在管理面板里回显：管理员误删邮件时不必重发。
--    invitations 只存哈希（可查询、不可反推），明文另存 invite_links 供回显。
--    （合规复核时记得说明：明文表等同「持有即有效」，见 EVIDENCE 安全说明。）

-- 2) 审计补操作者与目标：没有这两列，「谁对什么做了什么」根本问不出来。
ALTER TABLE audit_log
  ADD COLUMN actor_id text,
  ADD COLUMN actor_email text,
  ADD COLUMN target_type text,
  ADD COLUMN target_id text,
  ADD COLUMN detail jsonb;

CREATE INDEX audit_log_target_idx ON audit_log (tenant_id, target_id, id DESC);

-- 3) append-only：改删审计在库层面被拒，应用层不暴露改删接口不算防线。
--    触发器对表主与超级用户同样生效；RULE 路线见对照解 B。
CREATE FUNCTION audit_no_mutation() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP;
END $fn$;

CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_no_mutation();
