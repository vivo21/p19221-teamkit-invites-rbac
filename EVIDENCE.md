# EVIDENCE —— p19221 teamkit 题包台账

所有数字都是当场回读的原始输出，日志在 `evidence/raw/`（已随仓库入库并列入 MANIFEST）。
命令与期望值写在 `TASK.md` §5–§7。

## 0. 环境与版本

```
Node      v22.23.4
Next      15.5.31
vitest    2.1.8 (win32-x64 node-v22.23.4)
React     18.3.1 / @testing-library/react 16.1.0 / jsdom 25.0.1
PostgreSQL 17.6 on x86_64-windows, compiled by msvc-19.44.35213, 64-bit  @127.0.0.1:5433
OS        Windows 11 (win32)；判分路径不依赖 shell 特性，见 TASK §4
```

判分入口：`npx vitest run --config vitest.config.ts --reporter=basic`
（`global-setup` 自建 `teamkit` 库、迁移、灌数、起 `next start -p 8170`，见 TASK §5）。
切分支后判分前一律 `rm -rf .next && npm run build`，构建退出码逐分支记录在下表。

## 1. 全新空目录克隆复验（主台账）

在空目录 `D:/ClawHunt/deliverables/_p19221-clone-check` 全新 `git clone`，
`npm ci --no-audit --no-fund` 一次（六分支 `package.json`/`package-lock.json` 逐字节一致），
再逐分支 `git checkout` + `rm -rf .next` + `npm run build` + `npx vitest run`：

克隆复验已于 2026-12-27 执行完毕。clone HEAD `b023d2b`（= part1 文档提交）；
`npm ci --no-audit --no-fund` 退出码 0（216 packages，42s，日志 `clone_npm_ci.txt`）；
逐分支 `git checkout` 后 build 与判分（日志都在 `_p19221-clone-check/evidence/raw/`）：

| 分支 | clone 内 build | clone 内判分 | 红/绿 | 日志 |
| --- | --- | --- | --- | --- |
| main | 0 | 1（应有红） | **25 红 / 7 绿**，红集与 §2 矩阵逐例一致 | `clone_main_build.txt` / `clone_main_run.txt` |
| solution-ref | 0 | 0 | **0 红 / 32 绿** | `clone_solution-ref_build.txt` / `clone_solution-ref_run.txt` |
| alt-ref | 0 | 0 | **0 红 / 32 绿** | `clone_alt-ref_build.txt` / `clone_alt-ref_run.txt` |
| evade-1 | 0 | 1 | 恰红 **{i1, i5, c1}** / 29 绿 | `clone_evade-1_*` |
| evade-2 | 0 | 1 | 恰红 **{p3, p4, p7}** / 29 绿 | `clone_evade-2_*` |
| evade-3 | 0 | 1 | 恰红 **{c2}** / 31 绿 | `clone_evade-3_*` |

六分支 clone 判分打印的 seed 报告去重后仍只有 §6 那两行，`tokens_sha256` 与仓库内
六分支全新跑逐字节相同。第 2 枚提交只改 `EVIDENCE.md`、`SELF-CHECK.md`、
`MANIFEST.sha256` 三个文件——不影响运行的代码文件与 `b023d2b` 逐字节一致，
故克隆复验结论对最终 HEAD 依然成立。

## 2. 仓库内六分支台账（本轮全新跑）

每分支：`git checkout <b>` → `rm -rf .next` → `next build` → `vitest run --reporter=json`。

| 分支 | build exit | verify exit | 红 | 绿 | 红集合 |
| --- | --- | --- | --- | --- | --- |
| main | 0 | 1 | 25 | 7 | i1,i2,i3,i4,i5,i7,p2,p3,p4,p7,p8,c1,c2,c3,c4,c5,a1,a3,a4,f2,f3,f4,f5,f6,f7 |
| solution-ref | 0 | 0 | 0 | 32 | — |
| alt-ref | 0 | 0 | 0 | 32 | — |
| evade-1 | 0 | 1 | 3 | 29 | i1,i5,c1 |
| evade-2 | 0 | 1 | 3 | 29 | p3,p4,p7 |
| evade-3 | 0 | 1 | 1 | 31 | c2 |

日志：`evidence/raw/led_<分支>_build.txt`、`led_<分支>_run.txt`、`led_<分支>.json`。

两套参考解的稳定性另跑三轮（`solution_run{,_r2,_r3}.txt`、`alt_run{,_r2,_r3}.txt`），
六次全部 `Tests 32 passed (32)`；`c2` 在 alt-ref 上耗时 512ms，说明它真的等了锁窗口
而不是绕过（`holdMemberLocks` 500ms）。

### 逐例矩阵（32 例 × 6 分支，本轮同批产生）

| 例 | 用例 | main | solution-ref | alt-ref | evade-1 | evade-2 | evade-3 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| i1 | 创建只回显一次令牌，库里不留明文，有效期 72 小时 | **红** | 绿 | 绿 | **红** | 绿 | 绿 |
| i2 | 同邮箱重邀只续期：不新增记录，原链接仍然可用 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| i3 | 超过 72 小时后接受一律 410，且不建成员 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| i4 | 撤销后接受一律 410，且不建成员 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| i5 | 已用过的令牌再接受 410（单次消费） | **红** | 绿 | 绿 | **红** | 绿 | 绿 |
| i6 | 接受后成员只建一条（数据层唯一约束兜底） | 绿 | 绿 | 绿 | 绿 | 绿 | 绿 |
| i7 | 单租户有效邀请上限 20：第 21 条 409，计数不越界 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| p1 | owner 可以变更任意角色 | 绿 | 绿 | 绿 | 绿 | 绿 | 绿 |
| p2 | admin 不能改动 owner（403），且 owner 角色保持不变 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| p3 | member 不能创建邀请（403），库里不留痕 | **红** | 绿 | 绿 | 绿 | **红** | 绿 |
| p4 | viewer 的所有写操作都 403，且不产生任何副作用 | **红** | 绿 | 绿 | 绿 | **红** | 绿 |
| p5 | 最后一名 owner 降级 409，库里仍是 owner | 绿 | 绿 | 绿 | 绿 | 绿 | 绿 |
| p6 | 最后一名 owner 移除 409，成员仍在 | 绿 | 绿 | 绿 | 绿 | 绿 | 绿 |
| p7 | 4 角色 × 6 动作矩阵逐格成立 | **红** | 绿 | 绿 | 绿 | **红** | 绿 |
| p8 | 跨租户读写一律 404，不泄露存在性也不落写入 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| c1 | 同一令牌并发 10 次接受，只成功 1 次，其余 410 | **红** | 绿 | 绿 | **红** | 绿 | 绿 |
| c2 | 降级与移除并发，绝不出现「零 owner」租户 | **红** | 绿 | 绿 | 绿 | 绿 | **红** |
| c3 | 只剩 1 席时并发接受，绝不超员 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| c4 | 接受与撤销并发，终态自洽（撤销了就不该有成员） | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| c5 | 审计写入失败时回滚，不留半条成员记录 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| a1 | 邀请创建/接受/撤销与角色变更各留一条，带操作者与目标 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| a2 | 审计按 id 倒序分页，翻页不重叠不跳号 | 绿 | 绿 | 绿 | 绿 | 绿 | 绿 |
| a3 | 审计行不可改也不可删 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| a4 | 审计可按目标反查，结果全部落在该目标上 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| f1 | 按角色筛选：请求带 role 参数，表格只留该角色 | 绿 | 绿 | 绿 | 绿 | 绿 | 绿 |
| f5 | 最后一名 owner 的降级控件必须禁用 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| f6 | 角色变更：成功就地更新，失败回滚并给出错误文案 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| f8 | 空团队给出空态文案 | 绿 | 绿 | 绿 | 绿 | 绿 | 绿 |
| f2 | 邮箱不合法就地报错，且不发请求 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| f3 | 复制邀请链接给出「已复制」提示并写入剪贴板 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| f4 | 过期的待接受邀请置灰且不能撤销 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |
| f7 | 邀请按钮只对 owner 与 admin 可见 | **红** | 绿 | 绿 | 绿 | 绿 | 绿 |

基线七个绿是**有意的**：p1/p5/p6（单线程下正确的 owner 保护）、i6（`UNIQUE (tenant_id,email)`
在 001 就有）、a2（倒序分页基线已实现）、f1/f8（既有功能，作回归护栏）。
这七例的作用是把「不许回退」钉死：参考解与规避分支都必须保持它们绿。

## 3. 变异探针（对 solution-ref 施加单点突变，跑全套 32 例）

探针不是分支，改完即回滚；补丁存 `evidence/mutation/`，可 `git apply` 复现。
用途：证明每例**有牙**——不是「实现全绿所以测试全绿」。

| 探针 | 突变内容 | 补丁 | 实测红集合 | 绿 |
| --- | --- | --- | --- | --- |
| M1 | 认领的 `UPDATE … WHERE` 去掉 `status='pending'` | `m1_claim_guard.patch` | **i4, i5, c1** | 29 |
| M2 | 占席位去掉 `tenants` 行 `FOR UPDATE` | `m2_seat_lock.patch` | **c3** | 31 |
| M3 | 租户范围不符由 404 改成 403 | `m3_scope_status.patch` | **p8** | 31 |
| M4 | 角色变更审计不写 `detail:{from,to}` | `m4_audit_detail.patch` | **a1** | 31 |
| M5 | 最后一名 owner 的 select 不禁用（`disabled={false}`） | `m5_lastowner_disabled.patch` | **f5** | 31 |

M1 的红集合比直觉宽：去掉状态守卫后，撤销过的邀请也能被接受（i4 红），
说明「一次性认领」的条件同时兜住了撤销语义，不是只兜重复使用。

> 过程记录：前两次尝试里，探针改动在 `git diff` 里是空的（编辑未落到工作树），
> 于是「32 绿」是未突变的结果。此后固定为：改 → `git diff --stat` 非空 → 才构建判分。
> 这条纪律本身也是台账可信度的一部分。

## 4. 三条规避分支（恰红，证明「不完整实现与规避测试不通过」）

补丁：`evidence/evasion/evade-{1,2,3}.patch`（相对 `main`）。每条只动坏点所在文件。

| 分支 | 说法（听起来合理） | 坏点 | 实测红 | 绿 |
| --- | --- | --- | --- | --- |
| evade-1 | 面板要能回显邀请链接；受邀人常重复点链接，做成幂等 | 明文令牌进 `invite_links`；接受退化为「先读状态再写状态」 | **i1, i5, c1** | 29 |
| evade-2 | 按钮可见性就是权限判定，服务端只判登录与租户范围 | 服务端不再执行矩阵 | **p3, p4, p7** | 29 |
| evade-3 | 只读 count 不进写事务，短事务持锁更少 | 计数与写入之间无锁覆盖 | **c2** | 31 |

关键原始输出：

```
evade-1 i1  AssertionError: 明文令牌残留在：invite_links.token: expected [ 'invite_links.token' ] to deeply equal []
evade-3 c2  AssertionError: 两个动作后剩余 owner 必须 ≥1（响应 200/200）: expected 0 to be greater than or equal to 1
```

evade-3 的两条请求都返回 200、库里零 owner —— 判分断的是数据终态，不是状态码。
evade-1 的 c1 拿到 `1×200 + 若干 500`（唯一约束兜住部分插入），契约要求
`1×200 + 9×410`，同样是红；说明「有唯一约束兜底」不等于「语义正确」。

## 5. 字节对拍与哈希

六分支 `git ls-tree -r` 对比：**114 个文件逐字节一致**——40 个代码/配置/夹具
+ 16 个包装文件（六份文档、`solution/`、`alt/`、`evidence/evasion/`、
`evidence/mutation/` 共 10 枚补丁，六分支同 blob）+ 57 个原始台账文件
（`evidence/raw/`）+ `MANIFEST.sha256` 本身（它自列 113 条，不含自己）；含全部 `verifier/*`、
`scripts/migrate.js`、`scripts/seed.mjs`、`migrations/001_init.sql`、`package.json`、
`package-lock.json`、`vitest.config.ts`、`app/api/health|me|invitations/accept`、
`app/api/tenants/[tid]/members/[mid]/{route,role/route}.ts`、`lib/{db,clock,mail,tokens,types,validation,schema}.ts`
等），实现差异只发生在下表 15 个文件（`lib/policy.ts`、两枚 `002_*.sql` 为分支独有）。

| 文件 | main | solution-ref | alt-ref | evade-1 | evade-2 | evade-3 |
| --- | --- | --- | --- | --- | --- | --- |
| `app/api/tenants/[tid]/audit/route.ts` | 0c191cc8 | 5578f2bc | 5578f2bc | 5578f2bc | 5578f2bc | 5578f2bc |
| `app/api/tenants/[tid]/invitations/route.ts` | 89df5cb5 | f6275604 | f6275604 | f6275604 | f6275604 | f6275604 |
| `app/api/tenants/[tid]/members/route.ts` | 0e2b078e | 0e2b078e | 51df3e4d | 0e2b078e | df1fd5a5 | 0e2b078e |
| `components/InvitePanel.tsx` | 5a4a3675 | ab572dbd | ab572dbd | ab572dbd | ab572dbd | ab572dbd |
| `components/MembersTable.tsx` | 52ea287d | 844d9ae9 | 844d9ae9 | 844d9ae9 | 844d9ae9 | 844d9ae9 |
| `components/MembersWorkspace.tsx` | d35fb542 | 239d96dc | 239d96dc | 239d96dc | 239d96dc | 239d96dc |
| `lib/audit.ts` | 95a36cbd | c7166fd2 | c7166fd2 | c7166fd2 | c7166fd2 | c7166fd2 |
| `lib/policy.ts` | — | — | 3e317335 | — | — | — |
| `lib/rbac.ts` | a5b40465 | 86221fb6 | 4a7fd85e | 86221fb6 | 86221fb6 | 86221fb6 |
| `lib/service/audit.ts` | 9f6a2be6 | a372c2fb | a372c2fb | a372c2fb | a372c2fb | a372c2fb |
| `lib/service/invitations.ts` | 360d13fe | 44d9f99a | 3a11a557 | 75223f57 | 466f15ad | 44d9f99a |
| `lib/service/members.ts` | a4809c02 | 3dac63bf | 2fd2e70f | 3dac63bf | e4734048 | be60cd8f |
| `lib/session.ts` | f785e8ea | 8add0c10 | 8add0c10 | 8add0c10 | 8add0c10 | 8add0c10 |
| `migrations/002_hardening.sql` | — | a9dc9d14 | — | 6559cd42 | a9dc9d14 | a9dc9d14 |
| `migrations/002_policy_and_rules.sql` | — | — | 64fbd618 | — | — | — |

读法：`evade-1/2/3` 从 `solution-ref` 切出，只把坏点所在文件换掉，其余与 A 解同 blob；
`migrations/002_hardening.sql` 在 evade-1 里是 `6559cd42`（不再 DROP `invite_links`），
其余 A 系分支是 `a9dc9d14`。这正好印证「规避分支只动坏点」。

`MANIFEST.sha256` 列出六分支逐字节一致的文件（按 main 树内原始字节哈希），
分支自有文件不列（上表即其 blob 台账）。

## 6. seed 确定性

`scripts/seed.mjs` 固定 `SEED=20261226`、时间锚点 `2026-12-27T00:00:00.000Z`，
两次灌入逐字节一致（令牌哈希、计数、审计行都由 seed 推出，不用 `now()`）。

本轮六分支判分各自打印的 seed 报告去重后只有两行，差异**只有** `legacy_invite_links`：

```
{"seed":20261226,"anchor":"2026-12-27T00:00:00.000Z","legacy_invite_links":false,
 "tenants":"12","members":"60","invitations":"90","active_invites":"45",
 "expired_invites":"30","revoked_invites":"15","sessions":"60","audit_rows":"12",
 "tokens_sha256":"07748e6977ddd694e5617cd7f9d08f033238c9c98f1dc92b44f67de5119c67c1"}
{"seed":20261226,...,"legacy_invite_links":true, ... 其余完全相同 ...}
```

`legacy_invite_links=true` 只出现在保留明文表 `invite_links` 的分支（main、evade-1）：
seed 用 `to_regclass` 守卫，同一份 seed 在两版 schema 上都能跑，令牌指纹不变。
`audit_rows=12` 是预置审计（带 `actor_email`/`target_*`，列存在才写富版本），
a4 的「按目标反查」因此不依赖其他用例的副作用。

## 7. 与判分器缺陷相关的原始记录（不掩饰）

判分器自身在被判分支之间必须逐字节一致，所以它的缺陷修在 `main` 上再向六分支传播。
定稿前修过四处，都有原始日志：

1. `inviteRow` 漏 `created_at` → i1 `expected NaN`（`harness.ts` 补列）。
2. `a4` 断言漏 `await`（`expect(scalar(...)).toBe(1)` 恒假）→ 补 await。
3. `f3` 提交后同步 `getByTestId("invite-token")` 找不到节点——**基线在同一位置红**，
   属判分器时序缺陷 → 改 `findByTestId(..., {timeout:1500})`。
4. `c2` 红绿翻转 flaky（同一分支两次跑一次红一次绿）→ 新增 `holdMemberLocks(tenant,500ms)`
   把竞态窗口确定化；修复后基线必红、两套参考解必绿，三轮复跑一致
   （`baseline_run_pre_fix.txt` vs `baseline_run.txt`，`LEDGER_STABLE/SAME_AS_PRE_FIX`）。

夹具修正见 TASK §11-2（riverstone 22→16、orion 席位 6→12、acme 席位 8→14），
修的是样本池越契约，不是实现。

## 8. 复现命令

```bash
# 一键（六分支任一）
bash verifier/run.sh

# 六分支台账（仓库内）
for b in main solution-ref alt-ref evade-1 evade-2 evade-3; do
  git checkout $b && rm -rf .next && NEXT_TELEMETRY_DISABLED=1 npm run build \
    && npx vitest run --config vitest.config.ts --reporter=basic; done

# 在 main 上复现某条规避/参考解，再判分
git apply evidence/evasion/evade-2.patch && rm -rf .next && bash verifier/run.sh

# 单条探针
git apply evidence/mutation/m2_seat_lock.patch && rm -rf .next \
  && NEXT_TELEMETRY_DISABLED=1 npm run build && npm test && git checkout -- lib/
```
