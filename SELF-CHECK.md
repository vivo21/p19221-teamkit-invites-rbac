# SELF-CHECK —— p19221 teamkit 交付前自查（R1 冻结中，待主人放行）

完成 ≠ 可提交。本文件是提交前的自查报告；放行前不做任何 push / 建仓 / 交付 POST。

## 1. 交付物逐项核对（工单 AC ↔ 实际存在）

| 工单验收原文 | 交付物 | 位置 | 状态 |
| --- | --- | --- | --- |
| 「任务说明、初始 workspace、参考解、verifier 齐全」 | 题面 | `TASK.md`（§1–§11） | ✓ |
| | 初始 workspace | `main` 分支：Next 15 应用 + 5 张表 + 12 租户/60 成员/90 邀请合成数据 + PG 服务契约 | ✓ |
| | 参考解（两套不同机制） | `solution-ref` 32/32、`alt-ref` 32/32 | ✓ |
| | verifier | `verifier/` 6 文件 32 例 + `global-setup.mts` + `harness.ts` + `run.sh` | ✓ |
| 「环境能独立启动并稳定复现」 | 一键判分 | `verifier/run.sh`；六分支各 build+run 通过 | ✓ |
| | 稳定复现 | 两套参考解各三轮复跑 32/32；基线台账三次逐字节一致；seed 两次指纹一致 | ✓ |
| | 全新空目录克隆复验 | `_p19221-clone-check`（clone HEAD `b023d2b`）六分支 build+判分 | ✓ 六分支红绿与 §2 矩阵完全一致（EVIDENCE §1） |
| 「verifier 独立设计复核，覆盖功能与回归，含正确性检查，适用时含性能/交互」 | 覆盖 | 六面缺陷 → 32 例；并发 5 例（竞态/原子性）；前端交互 4 例 jsdom | ✓ |
| | 回归护栏 | 基线七绿（p1/p5/p6/i6/a2/f1/f8）在参考解与规避分支上必须保持绿 | ✓ |
| | 独立复核 | 五枚变异探针反证每例有牙（EVIDENCE §3） | ✓ |
| 「不完整实现与规避测试不通过；不同正确实现均通过」 | 规避 | evade-1 {i1,i5,c1}、evade-2 {p3,p4,p7}、evade-3 {c2}，各两轮复现 | ✓ |
| | 不同实现均通过 | A（行锁/TRIGGER/常量矩阵）与 B（咨询锁/RULE/策略表）同 32/32 | ✓ |
| 「附来源与授权说明」 | 来源 | `SOURCES.md`：原创声明 + 逐包许可证（当场从 node_modules 读 `license`）+ 合成数据声明 | ✓ |

## 2. 「测试真能拦住缺陷」

- **拿旧实现跑新测试必须失败**：基线（缺陷实现）在同一版判分器下 **25 红**；
  同一版判分器对两套参考解 32 绿。差分即证据（EVIDENCE §2）。
- **单点突变必翻红**：五枚探针各自只改一行，红集合精确命中该缺陷
  （M1 {i4,i5,c1} / M2 {c3} / M3 {p8} / M4 {a1} / M5 {f5}）。
  探针补丁在 `evidence/mutation/`，任何人可复跑。
- **并发用例不许靠运气**：`holdMemberLocks` 把竞态窗口撑到 500ms；
  修复前 c2 在同一分支上会红绿翻转（`baseline_run_pre_fix.txt` vs `baseline_run.txt`），
  修复后基线必红、两套解必绿、三轮一致。
- **规避分支只红该红的**：evade-3 只红 c2、其余 31 绿；如果判分器只是「一锅端」，
  不可能出现 1/3/3 这样互不重叠的红集合。

## 3. 期望值不由实现自证

- 32 例的期望值全部来自 `TASK.md` §3 的契约文字，而不是从实现反推：
  72h ±1h、配额 20、单次消费、矩阵 4×6（p7 的 `EXPECTED` 直接抄 §3.3 表格）、
  410/409/404/422 的分工、`effective` 四态、审计 `detail.from/to`。
- 状态码语义是**先定契约再写实现**：跨租户 404（不是 403）的理由写在
  `lib/session.ts` 注释与 TASK §3.4，探针 M3 专门把 404 改成 403 验证 p8 会红。
- 前端文案断言用需求侧的中文原文（「链接已复制」「还没有成员」「不能移除或降级
  最后一名所有者」），不用实现里生成的字符串反拷。
- **外部事实核对**（不靠记忆）：`DROP DATABASE … WITH (FORCE)` 需 PG ≥ 15（本机 17.6 实测）；
  `FOR UPDATE` 不可用于聚合 → 因此 owner 守卫改成「按 id 锁行再数 rowCount」；
  `ON CONFLICT … WHERE` 的推断必须匹配部分唯一索引谓词（001 里就有该索引）；
  RULE `DO INSTEAD NOTHING` 下 `UPDATE … RETURNING` 零行生效（alt 上 a3 绿即实测）。
  `xmax = 0` 判「本次命令插入」是经验手段，其正确性不靠它自己：alt 的续期语义由 i2/p7
  直接断言，若该标记失真这两例必红。

## 4. 可复现性与字节一致性

- 六分支 `git ls-tree -r` 对拍：**40 文件逐字节一致**（含全部判分器与 seed/迁移 001），
  差异只有 15 个文件（blob 表 EVIDENCE §5）。判分器不可能偏袒任何一解。
- seed 固定 `SEED`/锚点，六分支本轮报告去重后只差 `legacy_invite_links` 一个字段，
  `tokens_sha256=07748e6977ddd694e5617cd7f9d08f033238c9c98f1dc92b44f67de5119c67c1`（EVIDENCE §6）。
- 补丁可复放：五枚补丁在克隆（HEAD `b023d2b`）的 `main` 上 `git apply` 全部干净落地，
  逐文件 `git hash-object` 与对应分支树的 blob 逐字节一致，`git apply -R` 反向后无残留
  （日志 `_p19221-clone-check/evidence/raw/clone_patch_apply.txt`；git apply 的
  「trailing whitespace」告警是 CRLF 行尾的 CR 被计入——`.gitattributes` 用
  `* -text` 关闭一切转换，补丁与源文件 blob 即磁盘字节，故对拍与反向都精确无损）。
- `MANIFEST.sha256` 覆盖共享文件；原始判分日志（`evidence/raw/`）按 `.gitignore`
  收编为再生成工件，交付后 `verifier/run.sh` 现场重生成。
- 全新空目录 clone 复验：**已跑**（2026-12-27，clone HEAD `b023d2b`），六分支
  红绿与仓库内台账完全一致，台账回填 EVIDENCE §1，本项关闭。

## 5. 自述数字与实测一致

文档里出现的每个数字都有对应日志（`evidence/raw/`）：

| 文档自述 | 出处 |
| --- | --- |
| 基线 25 红 / 7 绿 | `led_main.json`（红集合逐项列出） |
| 参考解 32/32（各三轮） | `led_solution-ref.json`、`solution_run{,_r2,_r3}.txt`、`led_alt-ref.json`、`alt_run{,_r2,_r3}.txt` |
| evade 恰红 3/3/1 | `led_evade-*.json` + `evade1/2_status_r2.json` + `evade3_run_r2.txt` |
| 探针红集合 | `m1..m5_status.json` |
| 共享 57（MANIFEST 自列 56）/ 差异 15 文件 | `git ls-tree` 对拍输出（EVIDENCE §5 表） |
| seed 指纹 | 六分支判分日志里的 `seed ok:` 行 |
| 依赖版本与许可证 | `node_modules/<pkg>/package.json` 的 `version`/`license` 字段读取 |

未做到（因此不声称）：`c2` 未做多机器/多平台分布测（只在单机三轮 + 克隆内一轮）。

## 6. 合规与文案

- 全六分支文案扫描无 `占位 / placeholder / lorem / TODO / FIXME`（当场 `git grep` 为空）。
- 前端不暴露任何调试/演示开关（无 `window.__*`、无 `simulate=`、无 mock 面板）。
- 无真实数据与有效凭据：邮箱 `*.example`、令牌 seed 生成、判分不联网。
- 截图纪律：本包以程序化断言替代截图（DOM/HTTP/库内终态），不存在「截图覆盖不全」问题。

## 7. 已知边界（不掩饰）

1. 判分只在 Windows 单机跑过；`run.sh` 与 `global-setup` 不含平台特定分支，
   但未在 Linux CI 实测（PG 15+ 的 `WITH (FORCE)` 是唯一版本硬门槛）。
2. 探针五枚、规避三条，不是穷举；例如「审计写入用独立连接但不报错」这类
   规避未被单列分支（c5 会红，因为审计走 `pool` 时业务已提交）。
3. `c2` 的锁窗口 500ms 是夹具参数，不是产品 SLA；判分只断终态。
4. alt 解的策略表有 30s 缓存，权限变更最迟 30s 生效——这是可运维语义，
   已写进 `lib/policy.ts` 注释；若买家要求即时生效，属契约变更。
5. 真实 SSO、真实邮件、多实例部署、审计保留策略明确排除（TASK §10）。

## 8. 待主人动作

1. 换其他模型交叉验证本包（题面可读性、判分器是否可能偏袒、两套解是否真不同机制）。
2. 放行后再执行：建仓 + deploy key（HTTPS push 不通，走仓库级 SSH key）+
   推六分支 + `build_payload` + `linkcheck` + `POST solution` + R10 知识包。
3. 同时待汇报：p19009 / p18949 / p19198 三包已 R1 自查完成，汇报补交中。
