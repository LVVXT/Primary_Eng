# 详细设计说明书对照表（dd-mapping）

> 依据：`第四小组详细设计说明书.docx`（2026-10，11 章 + 8 张表）
> 对照对象：本仓库当前实现（小程序 + 云函数 `pe-api`）
> 版本：dd-design-v1.0 → 代码 v1.5.0（2026-11-15）

本文件逐项记录说明书的每个模块要求、落地位置与验证方式，并单独列出**已知偏差**，便于答辩与后续维护。

---

## 1. 模块对照

| 说明书 | 模块 | 落地位置 | 状态 | 说明 |
| --- | --- | --- | --- | --- |
| 3.1–3.6 | M1 用户登录与鉴权 | `server/auth.js`、`server/users.js`、`index.js` | ✅ | 账号口令 + 微信 openid 登录；令牌 HMAC 签名；状态校验在签发之前；登录写审计 |
| 3.1 约束 | 令牌 2 小时 | `auth.js#TOKEN_TTL` | ✅ | 访问令牌 7200 s；另发 7 天刷新令牌，客户端静默续期（见「扩展」） |
| 3.7–3.12 | M1-1 注册与绑定 | `auth.js#registerAccount / resolveBinding` | ✅ | 学生绑班级邀请码、家长绑孩子绑定码、教师绑班级并回写 `CLASS.TeacherID`；注册成功直接签发令牌 |
| 3.6(4) | 登录审计 `AuditLog.Write` | `server/logger.js#audit`、`server/repo.js` | ✅ | 落 `AUDIT_LOG` 表；超 300 条截断 |
| 4.1–4.6 | M2 词汇录入与分级发布 | `api.js#saveWord / auditWord / listBank / importBankWords`、`utils/level.js`、`mock/bank.js` | ✅ | 必填 + 正则 `^[A-Za-z][A-Za-z \-']{0,29}$`；查重先于分级；权重 0.5/0.3/0.2 存配置表；驳回必填原因并通知提交人；**内置题库 64 词 / 8 主题可勾选批量加入**（F2.1.1） |
| 5.1–5.6 | M3 分级测试主流程 | `api.js#quizStart / submitAnswer / finishSession`、`services/question.js` | ✅（题量偏差） | 组卷、逐题作答、正确率、升级写回 USER；题量见偏差 D1 |
| 5.7 | M3-1 答题判定与错题采集 | `utils/judge.js`、`api.js#applyCorrect / applyWrong / syncWrong` | ✅（掌握口径偏差） | 归一化六步与说明书 8.2 一致；错题按 (UserID, WordID) 唯一、次数累加；掌握口径见偏差 D2 |
| 6.1–6.6 | M4 训练方案生成 | `api.js#generatePlan`、`utils/train.js` | ✅ | 错题为空则按级别巩固；权重 `0.6×min(n,5)/5 + 0.4×e^(−Δt/7)`；≤10 词；方案题目快照；生成后推送站内通知 + 审计 |
| 7.1–7.6 | M5 学情报告 | `api.js#getReport`、`utils/level.js#computeGrade` | ✅ | 区间取数、指标计算、阈值查表、REPORT 快照、趋势 + 绝对水平双重预警、通知教师与家长 |
| 8.2 | K3 答案归一化 | `utils/judge.js#normalize` | ✅ | 六步：trim → 全角转半角 → 小写 → 去空格 → 去斜杠 → 弯引号转直引号 |
| F3.1 / M6 | 词汇展示与发音 | `utils/audio.js`、`services/config.js#audioBase`、`pages/word/word.js` | ✅ | 单例 InnerAudioContext；自定义音频 → TTS → 模拟三级降级；4 s 超时、错误码映射、连点 token 丢弃、onHide 停止 |
| 8.4 | K2 能力阈值表 | `mock/config.js#RULE_CONFIG.ability`、`api.js#abilityOf` | ✅ | A 需 rate ≥ 0.90 **且** progress ≥ 80%；B ≥ 0.75；C ≥ 0.60；否则 D |
| 8.1 | K4 分页与校验 | `api.js#pageParams` | ✅ | page ≥ 1、size ∈ [1, 50]，非法抛 1001 |
| 9.1–9.3 | 界面详细设计 | `pages/*`、`design.md` | ✅（P04/P02 布局偏差） | 见偏差 D4、D5 |
| 10.1 | 异常分类与处理 | `services/request.js`、`index.js` | ✅ | 输入/业务/状态/数据/系统五类；错误码 1001/1002/2001/3001–3007 |
| 10.2 | 日志规范 | `server/logger.js` | ✅ | ACCESS / BUSINESS / ERROR 三级；令牌留后 6 位、邮箱首字符、手机号前 3 后 4；口令与摘要不落日志 |
| 11.3 | 尚未解决问题 | — | 部分关闭 | 训练题型配比仍按词汇权重（未做）；报告区间仍固定 7 天；导出未做异步 |

---

## 2. 公共模块与算法

| 编号 | 说明书要求 | 实现 | 验证 |
| --- | --- | --- | --- |
| K1 指标计算 | 正确率、掌握数、进度、错题数 | `api.js#buildStats / rateOf / masteredCount` | `scripts/check.js` 62 项 |
| K2 阈值判定 | 表驱动返回 A/B/C/D | `api.js#abilityOf` | `scripts/check.js`、PRD AC-08/09 |
| K3 归一化 | 6 步归一 | `utils/judge.js#normalize` | `scripts/check.js` 判题用例 |
| K4 分页校验 | 统一分页参数 | `api.js#pageParams` | `scripts/check-e2e.js`【G2】5 项 |

---

## 3. 数据结构补充

说明书第 8 章定义了 8 张表；本实现在 `server/schema.js` 中**原样落地**，并新增 4 张扩展表承接说明书未覆盖的运行时状态：

| 表 | 来源 | 用途 |
| --- | --- | --- |
| `USER` `CLASS` `WORD` `QUESTION` `ANSWER_RECORD` `WRONG_WORD` `TRAIN_PLAN` `REPORT` | 说明书 8-1 ~ 8-8 | 逐字段对齐，字段名与说明书一致 |
| `USER_WORD_STATE` | 扩展 | 逐词掌握状态与 5/15/25 天复习排期（产品在说明书之后新增的复习机制） |
| `QUIZ_SESSION` | 扩展 | 测试/训练会话，支持断点续考 |
| `CONFIG` | 扩展 | 分级配置、阈值、版本、站内通知 |
| `AUDIT_LOG` | 扩展（说明书 3.6(4) 的审计要求） | 登录、发布、方案、报告、退出等关键动作轨迹 |

索引：说明书 5-2 的 13 个全部登记；另加 `uk_user_username`、`uk_state_user_word`、`idx_state_review`、`idx_session_user_time`、`idx_audit_user_time`、`idx_audit_action_time` 共 18 个。

> 字段级映射（说明书字段 ↔ 集合字段 ↔ 代码字段）见 `docs/db-mapping.md`。

---

## 4. 已知偏差（有意为之，已在 PRD 0.5 说明）

| 编号 | 说明书 | 当前实现 | 原因 |
| --- | --- | --- | --- |
| D1 | M3 每套固定 **10 题**，rate = 正确数/10 | 10 个词 × 3 阶段（中→英 / 英→中 / 拼写）= **30 题**，rate 按 30 题计 | 产品在教学验证后要求按题型分阶段整轮推进，10 题无法覆盖三阶段；升级线仍为 0.80 |
| D2 | M3-1 答对即 `WORD_STATE.SetMastered(TRUE)` | 首次答对→待复习，按 5/15/25 天三次复习后才 `state=3`；答错清零 | 产品要求引入复习机制，避免「答一次就掌握」；错题本 Mastered 跟随该状态 |
| D3 | 学生注册必须带有效班级邀请码 | 学生可留空（建立独立账号，不入班）；教师/家长必须有效 | 面向家庭的自助注册没有班级；留空时 `ClassID` 为空，教师/家长绑定强校验 |
| D4 | P04 顶部为进度条 + 剩余题数 | 顶部为阶段标签 + 进度条 + 题号 | 三阶段需要显式阶段提示 |
| D5 | P02 底部四宫格 + 打卡 | 单入口：tabBar + 词书卡 + 任务卡 + 左上角日历入口 | 上一轮产品要求精简入口、移除打卡（design.md 5.1） |
| D6 | 通知为 `Push` / `Notify`（外部推送） | 站内通知（`CONFIG.Notifications`）+ 「我的」消息卡片 | 未申请订阅消息模板；站内通知不依赖平台审核，可先跑通业务闭环 |
| D7 | 9.1 P03「音频走云存储 URL」 | 默认走第三方 TTS 模板，词条 `audio` 有值时优先 | 演示环境没有真人录音；接云存储后只需给词条填 `audio`，无需改代码（`audioBase` 可置空） |

---

## 5. 扩展（说明书未要求但为体验必需）

| 项 | 说明 |
| --- | --- |
| 刷新令牌 | 说明书要求访问令牌 2 小时并「过期重登」；为避免学生答题中途被踢出，增加 7 天刷新令牌 + 客户端静默续期（`services/cloud.js`），安全等价。 |
| 站内通知中心 | `getProfile` 下发按角色过滤的通知，`markNotificationsRead` 支持全部已读。 |
| 审计日志表 | 对应说明书 3.6(4) 的 `AuditLog.Write`，使「异常登录提醒 / 账号冻结」有数据基础。 |
| 访问日志 | 云函数入口统一记录 action、角色、用户、耗时、结果码，令牌脱敏。 |

---

## 6. 验证方式

```bash
node scripts/verify.js      # 结构 / 语法
node scripts/check.js       # 业务回归 62 项
node scripts/check-auth.js  # 鉴权 + 注册 101 项
node scripts/check-e2e.js   # 客户端 → 云函数全链路 75 项
node scripts/check-db.js    # 表结构 / 索引 / 约束 81 项
node scripts/check-audio.js # 发音：音源解析、降级、连点、停止（26 项）
node scripts/check-docs.js  # 文档一致性
```

云端连通性与业务验证见 PRD 15.3。
