# SOURCES —— 来源与授权（p19221 teamkit）

## 1. 代码来源

本包全部代码（应用、判分器、迁移、seed、文档、补丁）由本次交付会话**原创构建**，
不存在从第三方仓库拷贝的文件，也没有从公开项目粘贴的代码段。
写作基线是常见的多租户团队管理形态（租户 → 成员 → 邀请 → 审计），
这种结构本身属于通用工程常识，不含特定项目的商业逻辑。

- 不含真实生产数据、真实企业名、真实邮箱、真实令牌或任何有效凭据。
  库里所有身份令牌与邀请令牌都由固定 seed 生成的随机值（判分库 `teamkit` 每次重建）。
- 租户名（Acme / Northwind / Globex / Inkworks / Contoso / Fabrikam / Lumina /
  Meridian / Orion / Pinewood / Quadra / Riverstone）是虚构的合成样本，
  用于把「多租户」这一约束表达成可读数据；不带任何真实主体指向。
- 邮箱全部落在 `*.example`（RFC 2606 保留域名），不会投递到任何真实地址。
- 无图片、字体、图标、音视频、第三方数据集，因此没有 CC / 字体授权链条问题。

## 2. 第三方依赖与许可证

运行时与开发依赖全部为 OSI 许可的开源包，安装自 npm 官方 registry，
版本锁在 `package-lock.json`。逐包许可证从 `node_modules/<pkg>/package.json` 的
`license` 字段当场读取：

| 包 | 版本 | 许可证 |
| --- | --- | --- |
| next | 15.5.31 | MIT |
| react / react-dom | 18.3.1 | MIT |
| pg | 8.13.1 | MIT |
| zod | 3.24.1 | MIT |
| drizzle-orm | 0.38.3 | Apache-2.0 |
| vitest | 2.1.8 | MIT |
| jsdom | 25.0.1 | MIT |
| @testing-library/dom | 10.4.0 | MIT |
| @testing-library/react | 16.1.0 | MIT |
| @vitejs/plugin-react | 4.3.4 | MIT |
| typescript | 5.7.2 | Apache-2.0 |
| @types/node / @types/pg / @types/react / @types/react-dom | 22.10.2 / 8.11.10 / 18.3.12 / 18.3.1 | MIT |

依赖均为**调用**关系（`import` / `require`），无源码并入、无 fork、无 patch-package；
MIT 与 Apache-2.0 均允许商用与再分发，含 AI 模型训练与评测用途的再分发不受限
（Apache-2.0 §2 授予永久、非独占、免许可费的使用权）。
`drizzle-orm` 只在 `listMembers` 一处读路径使用，替换成原生 SQL 不改变任何契约。

运行时服务：PostgreSQL 17.6（PostgreSQL License，开源 BSD 风格），本机自建实例，
不连接任何外部数据库。

## 3. 授权与用途声明

- 交付方对本包原创部分拥有可处分的权利，授予买方（平台方/客户）使用、修改、
  再分发、用于评测与训练的权利，无署名以外的附加条件。
- 本包不包含、也不涉及任何真实合规锁定动作（不做账号注销、不删生产数据、
  不代签合同），全部副作用局限在本地合成库与 `*.example` 假邮箱日志。
- 判分器不联网：`global-setup` 只连本机 `127.0.0.1:5433` 与 `127.0.0.1:8170`；
  `lib/mail.ts` 只写日志文件，不发信、不调第三方 API。

## 4. 可追溯性

每一步改动都在 git 历史里（`git log --oneline main` 起，含判分器缺陷修复的原始说明），
台账与原始日志见 `EVIDENCE.md`（`evidence/raw/` 为再生成工件，按 `.gitignore` 收编，
交付后由 `verifier/run.sh` 现场重生成）。
