# teamkit —— 多租户团队邀请与 RBAC 题包（p19221）

Next.js 15 全栈（App Router + Route Handlers + PostgreSQL + React 客户端组件）
的**功能开发**题包：邀请令牌生命周期、权限矩阵与角色层级、席位与并发原子性、
append-only 审计、前端交互契约。判分器 6 文件 **32 例**全部程序化，
不读实现源码，只看 HTTP 语义、库里终态与 DOM 结构。

## 分支

| 分支 | 说明 | 判分 |
| --- | --- | --- |
| `main` | 初始 workspace（基线现场，六面缺陷真实存在） | 25 红 / 7 绿 |
| `solution-ref` | 参考解 A：事务 + 行锁 + 条件 UPDATE 认领 + TRIGGER append-only + 代码矩阵 | 32/32 |
| `alt-ref` | 参考解 B：租户级咨询锁 + 部分唯一索引 upsert + RULE 改写 + 策略表驱动 RBAC | 32/32 |
| `evade-1` | 规避：明文令牌入库 + 「幂等接受」 | 恰红 {i1, i5, c1} |
| `evade-2` | 规避：权限只在前端隐藏 | 恰红 {p3, p4, p7} |
| `evade-3` | 规避：owner 计数移出写事务 | 恰红 {c2} |

六分支只差 **15 个文件**（其中 `lib/policy.ts`、两枚 `002_*.sql` 为分支独有）；
判分器、seed、迁移 001、依赖锁文件等 **40 个文件逐字节一致**（EVIDENCE §5）。

## 快速开始

```bash
# 前置：PostgreSQL 17 在 127.0.0.1:5433（postgres/clawhunt123），判分端口 8170 空闲
bash verifier/run.sh        # npm ci → next build → 建库灌数 → 起服务 → 32 例
```

做这道题：读 `TASK.md`（题面与契约），从 `main` 出发只改 §3 列出的分支自有文件，
跑 `verifier/run.sh` 自测。两套完整改动的补丁形态在 `solution/feature.patch` 与
`alt/feature.patch`（在 `main` 工作区 `git apply` 即可复现）；
三条规避在 `evidence/evasion/evade-{1,2,3}.patch`；
五枚变异探针在 `evidence/mutation/`（对 `solution-ref` 施加单点突变，判完即回滚）。

## 文档地图

- `TASK.md` —— 题面：六面症状、既有契约（含权限矩阵与前端 testid 契约）、环境端口、
  判分口径、32 例清单、分支台账、验收映射、边界与修订边界、偏差声明
- `EVIDENCE.md` —— 台账：六分支逐例矩阵、五枚探针、三条规避、字节对拍与 blob 表、
  seed 指纹、判分器自身缺陷记录、复现命令
- `SOURCES.md` —— 来源与许可证（依赖逐包许可、数据合成声明、授权范围）
- `SELF-CHECK.md` —— 交付前自查（测试有无牙、期望值来源、可复现性、自述数字对账）
- `trajectory.md` —— 构建轨迹与踩坑实录（三轮推进，含失败与修复的原始细节）

## 合规

无真实数据、无有效凭据、无第三方拷贝代码；邮箱落 RFC 2606 保留域 `*.example`；
判分不联网（只连本机 PG 与判分端口）。详见 `SOURCES.md`。
