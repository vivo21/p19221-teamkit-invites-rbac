# teamkit —— 多租户团队邀请与 RBAC（Next.js 全栈·功能开发题，p19221）

工单原文标题：**[客户代发] B5 功能开发·Next.js 全栈·专家·#10208（平台托管 $113）**；
参考价 11300，成交价 10735；`response_locale=zh-CN`。本文件是题面：症状、契约、
判分口径、环境、验收映射与偏差声明。答题只需要读这一份 + 跑 `verifier/run.sh`。

## 1. 题目背景

`teamkit` 是一个多租户团队管理小产品，Next.js 15（App Router）全栈：

- 页面 `/teams/[tid]`：成员表、角色筛选、邀请面板、审计列表（React 客户端组件）；
- 接口 `/api/tenants/[tid]/{members,invitations,audit}`、`/api/invitations/accept`；
- 数据层 PostgreSQL：`tenants / members / invitations / sessions / audit_log`
  （外加一张基线遗留的明文令牌表 `invite_links`），`pg` 直连 + 少量 Drizzle 读路径。

基线现场是真实项目里最常见的「跑得很顺、但每一面都在漏」的形态：功能演示全绿，
一旦有两个用户同时点、或者有人读库，问题全部现形。本题要求在不改判分器的前提下，
把六面缺陷收口，并保持已有功能（筛选、复制、空态、错误提示）不回退。

## 2. 现场症状（不给答案）

| # | 症状（用户视角） | 现场证据 |
| --- | --- | --- |
| 1 | 邀请链接可以被用第二次；管理员面板里能看到历史链接的明文令牌 | `invite_links.token` 存明文；接受接口不判 `status` |
| 2 | 「过期」的邀请在列表里仍显示待处理，撤销后旧链接照样能进人 | 状态列只有 `pending`，过期只在读库时看得出来 |
| 3 | viewer 打开控制台删掉禁用属性就能发邀请、改角色 | 权限判定只出现在组件渲染分支里 |
| 4 | 两名 owner 同时被操作后，租户一个 owner 都不剩 | 先 `count(*)` 再 `UPDATE`，两条语句不在同一事务 |
| 5 | 席位只有 1 个时多人同时接受，团队人数超过 `seat_limit` | 先查席位再插成员，中间没有锁 |
| 6 | 审计里查不到「谁对谁做了什么」，而且审计行可以直接改删 | 缺 `actor_*`/`target_*`/`detail` 列；库层无约束 |

## 3. 必须遵守的既有契约

实现差异只允许发生在下列 13 个文件（`migrations/002_*.sql` 每解一枚，可自命名）：

```
app/api/tenants/[tid]/audit/route.ts
app/api/tenants/[tid]/invitations/route.ts
app/api/tenants/[tid]/members/route.ts
components/InvitePanel.tsx  components/MembersTable.tsx  components/MembersWorkspace.tsx
lib/audit.ts  lib/policy.ts(仅 alt)  lib/rbac.ts  lib/session.ts
lib/service/audit.ts  lib/service/invitations.ts  lib/service/members.ts
migrations/002_*.sql
```

`verifier/`、`scripts/`、`migrations/001_init.sql`、`package.json`、`vitest.config.ts`、
`app/api/health|me|invitations/accept|members/[mid]*` 等 **六分支逐字节一致**（见 EVIDENCE §5）。

### 3.1 邀请令牌与生命周期

- 令牌 `crypto.randomBytes(24)` → 43 字符 base64url；库里**只存 sha256**
  （`invitations.token_hash UNIQUE`），任何 text 列都不许出现明文（i1 扫全库）。
- 有效期 **72 小时**：`expires_at - created_at ∈ [71h, 73h]`（±1h 只是给时钟留余量）。
- **单次消费**：一条令牌最多建一名成员；重复使用一律 410（i5、c1）。
- 过期后接受 410、撤销后接受 410，且都不建成员（i3、i4）。
- 同邮箱重邀＝**只续期不换令牌**：`(tenant_id, email) WHERE status='pending'` 唯一，
  重邀不新增行、原链接仍可用（i2）。续期必须**严格更晚**（同毫秒重邀也算续期）。
- 单租户同时有效邀请 **≤ 20**，第 21 条 409 `INVITE_QUOTA`（i7）。
- 邀请只允许授予 `admin|member|viewer`，`owner` 不能通过邀请产生（422 `BAD_PAYLOAD`）。

### 3.2 `effective` 由服务端出口计算

列表返回 `status`（列值）与 `effective`（此刻这条邀请实际算什么）：
`revoked > accepted > (expires_at<=now ? expired : pending)`。
前端只渲染 `effective`，不得自行推断（f4 断言过期行置灰且撤销按钮消失）。

### 3.3 权限矩阵与角色层级

| 角色 | member.list | audit.list | invitation.create | invitation.revoke | member.change_role | member.remove |
| --- | --- | --- | --- | --- | --- | --- |
| owner | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| member | ✓ | ✓ | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |
| viewer | ✓ | ✓ | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |

矩阵之外还有两条**必须服务端强制**的规则：

1. **角色层级**：`owner` 角色的成员只能由 `owner` 变更或移除，admin 动 owner → 403（p2）。
2. **最后一名 owner**：降级或移除最后一名 owner → 409 `LAST_OWNER`，库里不得变化（p5、p6），
   并发下也不得出现「零 owner」租户（c2）。

前端按矩阵隐藏入口（f7 断言 viewer/member 看不到邀请按钮），
但**隐藏不是权限判定**，服务端必须独立判一遍（evade-2 就是只隐藏的下场）。

### 3.4 租户隔离

会话里的租户与路径里的租户不一致 → **404**（不是 403：403 会泄露「这个租户真的存在」）。
成员/邀请的取行必须把 `tenant_id` 放进 `WHERE`，跨租户 id 探测同样 404，且不落任何写入（p8）。

### 3.5 审计日志（append-only）

- 列：`tenant_id, action, created_at` + 解分支补 `actor_id, actor_email, target_type, target_id, detail(jsonb)`。
- 必须留痕的动作：`invitation.create`、`invitation.renew`、`invitation.accept`、
  `invitation.revoke`、`member.change_role`（`detail.from/to` 必填）、`member.remove`（a1）。
- 分页：`?limit=&before=<id>`，按 `id DESC`，翻页不重叠不跳号（a2）。
- 反查：`?target=<member_id>` 只返回该目标的动作（a4）。
- **不可改不可删**：直接下 SQL 的 `UPDATE`/`DELETE` 必须零行生效（a3）。
  TRIGGER 报错与 RULE 改写为空操作都算合格——口径是「改不动」，不是「必须抛异常」。
- 业务写与审计写必须在**同一事务**：审计失败整体回滚，不留半条成员（c5）。

### 3.6 席位与并发

- `tenants.seat_limit` 是硬上限：`members` 计数不得超过（c3）。
- 同一令牌并发 10 次接受：恰好 1 次 200，其余 410（c1）。
- 接受与撤销并发：终态自洽——`status=revoked` 就不得有成员，`accepted` 就必须有成员（c4）。
- 判分器用 `holdMemberLocks(tenant, 500ms)` 把「计数与写入」的竞态窗口确定化：
  正确实现要么挡住锁后重查、要么根本不在窗口内计数；只看运气的不算过（c2）。

### 3.7 前端契约（jsdom 判分，`data-testid` 与文案逐字断言）

| testid | 断言 |
| --- | --- |
| `role-filter` | 选择角色后请求必须带 `?role=`，表格只留该角色（f1） |
| `role-select-<id>` / `role-change-error` | 最后一名 owner 的 select 必须 `disabled`（f5）；变更失败就地回滚并显示服务端 message（f6） |
| `members-empty` | 空团队文案「还没有成员」（f8） |
| `invite-email` / `invite-error` | 邮箱不合法就地报错且**不发请求**（f2） |
| `invite-token` / `copy-link` | 提交后出现令牌，复制给出「链接已复制」并写剪贴板（f3） |
| `invitation-row-<id>` / `invitation-status-<id>` | 过期的 pending 行置灰（`is-expired`），撤销按钮不可用（f4） |
| `invite-open` | 邀请按钮只对 owner/admin 渲染（f7） |

## 4. 环境、端口与操作系统说明

| 依赖 | 版本（实测） | 说明 |
| --- | --- | --- |
| Node | v22.23.4 | `next start` 由 `process.execPath` 直接 spawn，不依赖 PATH 里的 npx |
| Next | 15.5.31 | App Router + Route Handlers；判分跑生产构建，不跑 dev |
| React | 18.3.1 | 前端用例 jsdom + @testing-library/react 16.1.0 |
| PostgreSQL | 17.6 @127.0.0.1:5433（`postgres/clawhunt123`） | 判分自建库 `teamkit`，用 `DROP DATABASE … WITH (FORCE)`（需 PG ≥ 15） |
| vitest | 2.1.8 | `fileParallelism:false`，`testTimeout` 60s |
| 判分端口 | 8170（`TEAMKIT_PORT` 可覆盖） | global-setup 先检查端口占用，占用即终止判分 |

- 数据全部合成：租户名与邮箱走 `*.example`（RFC 2606 保留域），令牌由固定 `SEED=20261226`
  与锚点 `2026-12-27T00:00:00Z` 推出，两次灌入逐字节一致（EVIDENCE §6）。
- Windows / Linux / macOS 同一条判分路径；清构建产物用 `rm -rf .next`（PowerShell 用
  `Remove-Item -Recurse .next`）。
- 本机无真实邮件与 SSO：`lib/mail.ts` 只落日志，身份走 `sessions` 表的 Bearer/Cookie 令牌；
  替换点见 §10。

## 5. 判分口径

- 6 个测试文件 **32 例**；文件串行（`fileParallelism:false`），租户切片互不干扰：
  `01` acme/quadra、`02` orion/inkworks、`03` riverstone/fabrikam/northwind、
  `04` meridian、`05`/`06` jsdom（不碰 HTTP）。
- `global-setup` 一次跑完：端口检查 → `DROP/CREATE DATABASE teamkit WITH (FORCE)` →
  `scripts/migrate.js`（按文件名序应用 `migrations/*.sql`）→ `scripts/seed.mjs` →
  校验 `.next/BUILD_ID` → spawn `next start -p 8170` → 探 `/api/health` → 收尾杀进程。
  任何一步失败即终止，绝不让用例在坏环境下跑出「红」。
- 判分**不读实现源码**：只看 HTTP 语义、库里终态、DOM 结构、剪贴板写入与进程输出。
  用什么锁、什么迁移语句、叫不叫 `policy.ts`，都不影响判分。
- 时间断言只有上界或因果下界（令牌长度、72h 容差、并发窗口 500ms），没有毫秒赌博。
- 状态码即契约：401/403/404/409/410/422/500 逐条断言，错误体 `{error, message}`。

## 6. 启动与判分步骤

```bash
# 前置：PostgreSQL 17 在 127.0.0.1:5433（postgres/clawhunt123）；8170 空闲
bash verifier/run.sh            # npm ci → next build → 32 例
```

手工分步：

```bash
npm ci --no-audit --no-fund
NEXT_TELEMETRY_DISABLED=1 npm run build
npm test                        # vitest run --config vitest.config.ts --reporter=basic
# 手动看页面：npm run migrate && npm run seed && npm start  → http://127.0.0.1:3000/teams/acme
```

切分支后判分前必须重建构建产物（`rm -rf .next && npm run build`），
`run.sh` 已包含这一步。

## 7. verifier 32 例

| 组 | 文件 | 例 |
| --- | --- | --- |
| 邀请生命周期 | `01-invitations.test.ts` | i1 明文扫描+72h；i2 重邀只续期、原链接可用；i3 过期 410 不建成员；i4 撤销 410 不建成员；i5 单次消费；i6 成员只建一条；i7 配额 20 |
| 权限与隔离 | `02-roles.test.ts` | p1 owner 任意变更；p2 admin 不能动 owner；p3 member 不能发邀请；p4 viewer 写操作全 403 无副作用；p5/p6 最后一名 owner 409；p7 4×6 矩阵逐格；p8 跨租户一律 404 |
| 并发原子性 | `03-concurrency.test.ts` | c1 同令牌并发 10 次；c2 降级+移除并发不得零 owner；c3 只剩 1 席并发接受；c4 接受与撤销并发终态自洽；c5 审计炸掉整体回滚 |
| 审计 | `04-audit.test.ts` | a1 四动作留痕带操作者/目标/detail；a2 倒序分页不重叠；a3 改删零行生效；a4 按目标反查 |
| 前端·成员 | `05-frontend-members.test.tsx` | f1 角色筛选；f5 最后一名 owner 禁用；f6 失败回滚+错误文案；f8 空态 |
| 前端·邀请 | `06-frontend-invites.test.tsx` | f2 邮箱校验不发请求；f3 复制令牌与提示；f4 过期置灰不可撤销；f7 邀请按钮可见性 |

## 8. 分支与台账（完整实测见 EVIDENCE.md）

| 分支 | 说明 | 判分（本轮全新跑） |
| --- | --- | --- |
| `main` | 初始 workspace：基线现场，六面缺陷真实存在 | **25 红 / 7 绿** |
| `solution-ref` | 参考解 A：事务 + 行锁（`FOR UPDATE`）+ 条件 UPDATE 认领 + TRIGGER append-only + 代码常量矩阵 | **32 / 32**（三次复跑一致） |
| `alt-ref` | 参考解 B：租户级咨询锁 + 部分唯一索引 upsert + RULE 改写 + `role_permissions` 策略表 | **32 / 32**（三次复跑一致） |
| `evade-1` | 规避：明文令牌入库 + 「幂等接受」 | 恰红 **{i1, i5, c1}** |
| `evade-2` | 规避：权限只在前端隐藏 | 恰红 **{p3, p4, p7}** |
| `evade-3` | 规避：owner 计数移出写事务 | 恰红 **{c2}** |

两套参考解机制刻意不重叠（行锁 vs 咨询锁、TRIGGER vs RULE、常量矩阵 vs 策略表、
SELECT…FOR UPDATE vs upsert），**必须都过 32 例**；三条规避分支各自只动坏点所在文件，
红集合精确落在对应缺陷上，其余 29–31 例保持绿。

补丁形态：`solution/feature.patch`、`alt/feature.patch`、
`evidence/evasion/evade-{1,2,3}.patch`，在 `main` 工作区 `git apply` 即可复现。

## 9. 验收标准映射（工单五条）

| 工单验收 | 本包对应物 | 证据位置 |
| --- | --- | --- |
| 1 完整的「Next.js 全栈·功能开发」题：任务说明、初始 workspace、参考解、verifier 齐全 | 本 `TASK.md`；`main` 分支即初始 workspace（模块/依赖/合成业务数据/PG 服务齐全）；两套参考解；32 例判分器 | 本文件 §1–§7；EVIDENCE §1–§2 |
| 2 环境能独立启动并稳定复现 | `verifier/run.sh` 一键（装依赖→构建→建库→灌数→起服务→判分）；六分支各跑通；全新空目录 clone 复验 | EVIDENCE §1（克隆复验）、§6（seed 逐字节）、§7（复现命令） |
| 3 verifier 独立设计复核，覆盖功能与回归，含正确性检查，适用时含性能/交互 | 六面缺陷 → 32 例逐面覆盖；4 例前端交互（jsdom）；并发用例即性能/竞态维度；判分器与实现解耦、由五枚变异探针反证有牙 | EVIDENCE §2（逐例矩阵）、§3（探针） |
| 4 不完整实现与规避测试不通过；不同正确实现均通过 | 三条 evade 恰红（29/29/31 绿）；两套机制不同的参考解均 32/32 | EVIDENCE §4、§2 |
| 5 附来源与授权说明 | 全部代码本次构建原创；依赖许可证清单；数据全合成（保留域邮箱、无真实凭据） | `SOURCES.md` |

题面另要求「每题须含：任务说明、初始 workspace（保留模块关系/依赖/业务数据/必要服务）、
参考解、验收标准或 verifier」——逐项同上表第一行；「多轮反馈下持续修改并保留已有功能」
的轨迹见 `trajectory.md`（前端既有功能 f1/f8 在两套参考解上必须保持绿，即回归护栏）。

## 10. 边界与修订边界

**明确不做（也不判）**：真实 SSO/HttpOnly Cookie、真实邮件投递、移动端与响应式布局、
计费与配额计费、审计导出与保留策略、速率限制、审计 UI 的分页虚拟化、
`members` 的软删除与恢复、批量邀请导入、真实多实例部署（属 p19009 范围）。

**桩替换点（真实项目接入时改这里）**：
`lib/session.ts` 的 `resolveActorByToken`（换成 SSO 会话校验，`Actor` 形状不变）；
`lib/mail.ts` 的 `sendInviteEmail`（换成真实投递，签名不变）；
`lib/clock.ts` 的 `now()`（判分锚点，生产去掉）；
`scripts/seed.mjs`（换成真实数据迁移，`migrations/001_init.sql` 的列名即契约）。

**修订边界**：交付后如需返工，只允许在 §3 列出的分支自有文件内改；
`verifier/`、`scripts/`、`migrations/001_init.sql` 逐字节不动。
若返工要求改判分器（例如放宽 410 的语义、去掉 a3 的库层约束），属于契约变更，
必须重新报价，不算返修。

## 11. 与竞标承诺的偏差（如实声明）

1. **基线红数**：投标时预估基线「约 26 红 / 6 绿」，定稿实测 **25 红 / 7 绿**。
   原因两处，都已回读：
   - p5/p6（最后一名 owner 降级/移除应 409）在基线的「先数后改」写法下
     **单线程也能正确返回 409**——该缺陷只在并发下暴露（c2），所以这两例基线绿；
   - c2（降级与移除并发不得零 owner）原先「看 OS 调度运气」，判分器加了
     `holdMemberLocks` 行锁窗口后基线必红。净变化 −1 红。
2. **夹具修正（不是实现缺陷）**：三处 seed/判分夹具会让正确实现假红，已修并留证——
   `riverstone` 预置 22 条有效邀请超过契约上限 20，会把参考解自己的样本挡在配额外
   （c1/c4/c5 连锁假红）→ 改 16，另 6 条挪去 `acme`（总量不变：租户 12、成员 60、
   邀请 90、active 45）；`orion` 席位 6→12（p7 的一次性删除靶子会被 p7 自己占满）；
   `acme` 席位 8→14（i2/i3/i4 的接受会占席）。判分器 `f3` 提交后同步 `getByTestId`
   拿不到 `invite-token`（基线也在同一位置红）→ 改 `findByTestId`（1500ms 上界）。
3. **审计防改删的口径**：a3 断言「`UPDATE`/`DELETE` 零行生效」，不要求必须抛异常。
   因此参考解 A 的 TRIGGER `RAISE EXCEPTION` 与参考解 B 的 RULE `DO INSTEAD NOTHING`
   都合格。如果买家期望「必须报错」，那是契约变更（见 §10 修订边界）。
4. **令牌明文扫描的范围**：i1 扫 `public` schema 全部 text/varchar 列
   （`sessions` 除外——会话令牌本就是明文凭据，题面不判它）。若买家要求连会话令牌
   也哈希化，属新增契约，不在本包范围。
