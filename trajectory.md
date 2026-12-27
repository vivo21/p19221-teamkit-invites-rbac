# trajectory —— 构建轨迹与踩坑实录（p19221 teamkit）

三轮推进，每轮的判分/构建日志留在 `evidence/raw/`（再生成工件，见 `.gitignore`）。
所有数字都是当场回读，不做事后估。

## 轮 1 · 基线现场与判分器定稿

- 基线的六面缺陷全部做成**自然写法**而不是稻草人：`invite_links` 明文表（管理员
  要能回显链接的产物）、状态列只有 `pending`（过期在应用里「不算」）、
  `requireAction` 只被组件 import、owner 保护「先 count 再 UPDATE」、
  席位「先查再插」、审计只有 `action` 一列且库层无约束。
- 第一版判分器跑基线就暴露出**判分器自己的四处缺陷**（先于所有台账修掉，六分支同版）：
  1. `inviteRow` 漏选 `created_at` → i1 断言 `expected NaN`；
  2. `a4` 写成 `expect(scalar(...)).toBe(1)` 漏 `await` → 断言恒假；
  3. `f3` 提交后用同步 `getByTestId` 找 `invite-token` → 基线在同一位置红，
     实为判分时序缺陷（React 状态未 flush）→ 改 `findByTestId(..., {timeout:1500})`；
  4. `c2` 红绿翻转 flaky：两条常被 OS 调度成先后执行，「先数后改」侥幸通过 →
     在 `verifier/harness.ts` 新增 `holdMemberLocks(tenant, holdMs)`，
     harness 事务对租户 members 行持 `FOR UPDATE` 500ms。普通 `SELECT count(*)`
     不被行锁挡住、`UPDATE/DELETE` 会排队，于是「先数 owner 再更新」的实现
     **必然**在窗口内计数、释放后写入；原子实现挡住后会在释放时重查。
     竞态从「看运气」变成「必然重叠」，这是并发类用例唯一可信的写法。
- 夹具三处越契约，修正并留证（不是实现缺陷）：
  - `riverstone` 预置 22 条有效邀请 > 契约上限 20 → 参考解自己的样本被配额挡掉，
    c1/c4/c5 连锁假红 → 改 16（另 6 条挪去 acme，总量不变）；
  - `orion` 席位 6 → p7 的一次性删除靶子会被 p7 自己接受填满 → 12；
  - `acme` 席位 8 → i2/i3/i4 的接受占席，i5/i6 撞 `SEATS_FULL` → 14。
  注释写进 `scripts/seed.mjs`：「任何样本池 ≥20 的预置都会让正确实现把自己的样本挡在配額外」。
- 基线台账定版：**25 红 / 7 绿**（七绿 p1/p5/p6/i6/a2/f1/f8 是回归护栏），三次复跑逐字节一致。
  投标预估「约 26 红」，偏差两处如实写进 `TASK.md` §11-1。

## 轮 2 · 两套正确实现（机制刻意不重叠）

- **solution-ref（A）**：`withTransaction` + 条件 UPDATE 认领邀请
  （`WHERE token_hash=$1 AND status='pending' AND expires_at>$2`）+
  席位用 `SELECT seat_limit FROM tenants FOR UPDATE` + owner 守卫用
  `SELECT id ... ORDER BY id FOR UPDATE`（`count(*)` 不能带 `FOR UPDATE`，
  聚合与行锁互斥，所以锁行再数 `rowCount`）+ 审计防改删用 TRIGGER `RAISE EXCEPTION`
  + 权限用代码常量矩阵。锁序统一「邀请行 → 租户行 → 成员写入」与
  「owner 行集（id 序）→ 目标行」，避免死锁。**32/32**，三轮复跑一致。
- **alt-ref（B）**：重邀用一条 upsert 踩部分唯一索引
  （`ON CONFLICT (tenant_id,email) WHERE status='pending' DO UPDATE SET
  expires_at = GREATEST(...)`，`xmax = 0` 判新建/续期）+ 新建后同事务复查配额 +
  席位与 owner 各用一枚租户级 `pg_advisory_xact_lock` + 审计防改删用
  **RULE `DO INSTEAD NOTHING`** + 权限由 `role_permissions` 策略表驱动
  （`lib/policy.ts` 查表 + 30s 缓存）。**32/32**，三轮复跑一致。
- B 解两次翻车与修复：
  1. 迁移里引用了并不存在的 `role_catalog` 表 → 改成 `CHECK IN` 枚举 + 16 行策略 INSERT；
  2. `lib/rbac.ts` 若查库，会被客户端组件（`InvitePanel`/`MembersWorkspace` import `can()`）
     把 `pg` 拖进浏览器包 → 客户端可见性与服务端权威判定拆成
     `lib/rbac.ts`（纯矩阵）与 `lib/policy.ts`（查库），并在文件头注明「本模块绝不能 import pg」。
     服务端 `requireAction` 因此变异步，漏 `await` 就是**浮动的 Promise**——
     403 会被静默吞掉，route 里逐个补 `await`（这正是 p3/p4/p7 的照妖镜）。
- 两解在契约上收敛、在机制上刻意分岔（行锁 vs 咨询锁、TRIGGER vs RULE、
  常量矩阵 vs 策略表、SELECT…FOR UPDATE vs upsert）。收敛点写进 EVIDENCE §3 的口径说明：
  a3 判的是「改删零行生效」，两种库层手段都算合格。

## 轮 3 · 规避、探针、台账与打包

- 三条规避分支从 `solution-ref` 切出，只把坏点所在文件换掉，红集合精确：
  evade-1 {i1,i5,c1}、evade-2 {p3,p4,p7}、evade-3 {c2}；
  各跑两轮复现一致（`led_evade-*.json`、`evade*_status_r2.json`）。
- 五枚变异探针（对 A 解单点突变，判完回滚）：M1 {i4,i5,c1}、M2 {c3}、M3 {p8}、
  M4 {a1}、M5 {f5}。其中 M1 的红集合比预期宽（撤销语义也被状态守卫兜住），
  已写进 EVIDENCE §3。
- **探针纪律（本轮新踩的坑）**：前两次探针尝试里，编辑没有真正落到工作树，
  `git diff` 是 0 字节，判分跑出「32 绿」——那其实是**未突变**的结果。
  此后固定为「改 → `git diff --stat` 非空 → 才构建判分」，
  并且「捕获补丁」与「回滚」不再放同一条命令链里。
- 打包：`solution/feature.patch`(755 行) / `alt/feature.patch`(832 行) /
  `evidence/evasion/evade-*.patch` / `evidence/mutation/m*.patch`；
  六分支共享 40 文件、差异 15 文件（`git ls-tree -r` blob 表进 EVIDENCE §5）；
  文档 + 补丁 + `MANIFEST.sha256` 在六分支上逐字节一致（两枚文档提交）。
- 全新空目录 clone 复验：`npm ci` 一次、六分支逐个 build + 判分，
  结果与 SHA 记在 EVIDENCE §1。
