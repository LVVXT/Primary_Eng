# 数据库设计落地说明（对照《第四小组数据库设计说明书》v1.0）

> 适用范围：`cloudfunctions/pe-api` 后端与小程序端数据层
> 对照文档：《第四小组数据库设计说明书》v1.0（2026-10，外部文档，未随仓库分发）
> 代码版本：`pe-api@1.4.0`，schema 标识 `db-design-v1.0`

---

## 1. 目标与范围

说明书的 8 张核心表、62 个数据项、13 个索引，全部在代码中落地。落地方式受运行环境约束：

| 约束 | 说明书的假设 | 本项目的实际做法 |
| --- | --- | --- |
| 数据库 | MySQL 8.0 或云开发数据库 | CloudBase NoSQL（已部署环境 `pri-eng1-d5gujvaghe0a24986`） |
| 表 | 关系表 + DDL | 集合（collection），字段名与说明书一致；无 DDL，约束在写入前由应用层校验 |
| 外键 | 数据库 FK + 级联 | 应用层引用校验（写入前查被引用行是否存在），删除策略在业务层实现 |
| 类型 | char / varchar / json / datetime / date / decimal | string / json / number（datetime 存毫秒时间戳，date 存 `YYYY-MM-DD`） |
| 事务 | InnoDB 事务 | 单次请求内串行写；写失败抛出并整体回滚到上一份基线（见 §7.4） |

**改动前后**

| | 改动前 | 改动后 |
| --- | --- | --- |
| 存储 | 单文档 `pe_state/main` 快照 + 账号集合 `pe_accounts` | 8 张说明书表 + 3 张扩展表（共 11 个集合）+ `USER` 表统一存账号 |
| 读取 | 一次读整份快照 | 冷启动按表分页读取并组装，实例内缓存 |
| 写入 | 每次请求整份覆盖（~60 KB） | 行级差量：只 upsert 变化的行、删除消失的行 |
| 校验 | 业务规则内嵌 | 说明书第 6 章约束前置为 `schema.validateRow` / `checkUnique`，写前统一校验 |

---

## 2. 表清单

| # | 说明书表 | 集合 | 主键 | 代码归属 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 1 | USER | `USER` | UserID | `server/users.js` + `server/auth.js` | 账号、角色、班级/家长关联、口令摘要 |
| 2 | CLASS | `CLASS` | ClassID | `server/repo.js` | 班级与邀请码 |
| 3 | WORD | `WORD` | WordID | `server/repo.js` | 词库主数据 |
| 4 | QUESTION | `QUESTION` | QuestionID | `server/repo.js` | 题目（由会话题目快照沉淀） |
| 5 | ANSWER_RECORD | `ANSWER_RECORD` | RecordID | `server/repo.js` | 答题记录（只增不改） |
| 6 | WRONG_WORD | `WRONG_WORD` | WrongID | `server/repo.js` | 错题（按 用户+词汇 唯一） |
| 7 | TRAIN_PLAN | `TRAIN_PLAN` | PlanID | `server/repo.js` | 训练方案（题目 JSON 快照） |
| 8 | REPORT | `REPORT` | ReportID | `server/repo.js` | 学情报告（只读快照） |
| E1 | — | `USER_WORD_STATE` | StateID | `server/repo.js` | 扩展：逐词掌握状态与 5/15/25 天复习 |
| E2 | — | `QUIZ_SESSION` | SessionID | `server/repo.js` | 扩展：测试/训练会话（断点续考、阶段重练） |
| E3 | — | `CONFIG` | ConfigID | `server/repo.js` | 扩展：分级配置、阈值、版本、通知 |

> `pe_state` 仅作为**旧数据迁移来源**保留，迁移完成后不再写入；确认无误后可删除该集合。

---

## 3. 字段对照

### 3.1 USER（说明书 8-1）

| 说明书字段 | 类型 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- | --- |
| UserID | char(20) PK | `UserID` | `account.userId` | 前缀 U + 毫秒时间戳 + 3 位随机 |
| Name | varchar(20) | `Name` | `account.name` | 姓名/昵称 |
| Role | tinyint | `Role` | `account.role` | 1 学生 / 2 教师 / 3 家长 |
| Phone | char(11) UQ | `Phone` | — | 演示账号无手机号，留空 |
| PhoneEnc | varchar(128) | `PhoneEnc` | — | 预留（AES 密文） |
| Password | char(64) | `Password` | `account.hash` | PBKDF2-SHA256 摘要（64 位十六进制，与 bcrypt 位宽一致） |
| ClassID | char(20) FK→CLASS | `ClassID` | `account.classId` | 学生/家长所属班级；**空串表示「未加入班级」**（未填邀请码注册的学生） |
| ParentID | char(20) FK→USER | `ParentID` | `account.parentId` | 学生的家长 UserID |
| CreateTime | datetime | `CreateTime` | `account.createdAt` | 毫秒时间戳 |
| Status | tinyint | `Status` | `account.status` | 1 正常 / 0 冻结 |
| ConsentTime | datetime | `ConsentTime` | — | 监护人授权时间（注册/建号时写入） |
| *扩展* | — | `Username` UQ | `account.username` | 登录名（小程序无手机号，登录以用户名/邮箱为主） |
| *扩展* | — | `Email` | `account.email` | 注册邮箱，可作为登录标识 |
| *扩展* | — | `OpenId` | `account.openid` | 微信一键登录绑定 |
| *扩展* | json | `Extra` | `account.salt` / `tokenVersion` / `avatar` / `avatarUrl` / `bindCode` / `studentId` / `level` / `tag` / `source` / `lastLoginAt` | 未在说明书中定义、但登录与展示必需的字段；`avatar` 是姓名首字，`avatarUrl` 是微信头像地址（`cloud://` 或 https，未绑定微信时为空） |

> **数据隔离（v1.8）**：`USER` 行是「谁能看哪些数据」的唯一依据。学生 `UserID` 即其学习数据的归属人；家长通过 `Extra.StudentID` 指向孩子；教师 `Extra.StudentID` 为空。`server/repo.js#scopeRows` 按归属人过滤私有集合，`classRoster` 则按 `Role=1 + ClassID + Status≠0` 生成班级名册。

### 3.2 CLASS（说明书 8-2）

| 说明书字段 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- |
| ClassID | `ClassID` | `state.classes[].id` / `state.classInfo.id` | 主键，如 C302；多班级时 `classes` 为全量，`classInfo` 是当前账号所在班 |
| ClassName | `ClassName` | `state.classInfo.name` | 三（2）班 |
| Grade | `Grade` | `state.classInfo.grade` | 三年级 |
| TeacherID | `TeacherID` | `state.classes[].teacherId` | 指向 USER.UserID；教师端按 `TeacherID = 当前教师` 解析自己的班；旧快照缺省时用演示教师兜底 |
| CreateTime | `CreateTime` | `state.classInfo.createTime` | 建班时间 |
| InviteCode | `InviteCode` | `state.classInfo.inviteCode` | 8 位邀请码 A7K2P9QX |
| *扩展* | `Extra.StudentCount` | 不参与读写 | 仅作历史字段保留；**班级人数实时由 `USER` 聚合**（Role=1 + 同 ClassID + Status≠0），不写死 |

### 3.3 WORD（说明书 8-3）

| 说明书字段 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- |
| WordID | `WordID` | `word.id` | 前缀 W |
| Word | `Word` | `word.word` | 唯一（uk_word_word） |
| Phonetic | `Phonetic` | `word.us` | 美音音标 |
| Meaning | `Meaning` | `word.cn` | 中文释义 |
| PartOfSpeech | `PartOfSpeech` | `word.pos` | n. / v. / adj. |
| Level | `Level` | `word.level` | 1~6，CHECK 约束 |
| Frequency | `Frequency` | `word.freq` | 代码用 `high/mid/low`，落库映射 1/2/3 |
| Example | `Example` | `word.en` | 例句 |
| Unit | `Unit` | `word.unit` | 教材单元 |
| Status | `Status` | `word.status` | 0 待审 / 1 发布 / 2 驳回 / 3 停用 |
| AuditNote | `AuditNote` | `word.auditNote` | 驳回原因 |
| *扩展* | `Extra` | `uk` / `cnS` / `posLabel` / `roots` / `audio` / `submitter` / `auditor` | 英音、例句译文、词根拆解、音频 |

### 3.4 QUESTION（说明书 8-4）

| 说明书字段 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- |
| QuestionID | `QuestionID` | `q.id` | 形如 `Q_W025_1`；听力题为 `L001`~`L090` |
| Type | `Type` | `q.type` | 1 中→英 / 2 拼写 / **3 听音（v1.7 启用）** / **4 英→中（扩展）** |
| Content | `Content` | `q.stem` | 题干 |
| Options | `Options` | `q.options` | JSON 数组 |
| Answer | `Answer` | `q.answerText` | 标准答案文本（原始选项 ID 存 `Extra.RawAnswer`） |
| WordID | `WordID` | `q.wordId` | 外键 → WORD；**听力题无挂词，故不投影到本表**（见下） |
| Difficulty | `Difficulty` | 会话题目：`word.level` 推导；听力题：`q.difficulty` | 推导式 `round(0.6×Level+0.6)`，限制 1~5；听力题直接取 1 基础 / 2 进阶 / 3 挑战 |
| CreateTime | `CreateTime` | 会话/方案创建时间 | |
| *扩展* | `Extra.Subtype / DifficultyLabel / StageLabel` | `q.subtype / q.difficultyLabel / q.stageLabel` | 听力题型与难度文案 |

> 题目当前不单独维护，随会话（`QUIZ_SESSION`）与方案（`TRAIN_PLAN`）的题目快照按 ID 去重沉淀。
>
> **听力题例外（v1.7）**：`mock/listen.js` 的 90 道听力题来自内置题库、不挂具体词条，而说明书要求 `QUESTION.WordID` 必填，因此 `repo.js#questionRows` 跳过 `type=3 && !wordId` 的题目，不写入 `QUESTION`；作答仍写 `ANSWER_RECORD`（`Extra.Type=3`、`Extra.WordID` 为空），统计按题型可追溯。

### 3.5 ANSWER_RECORD（说明书 8-5）

| 说明书字段 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- |
| RecordID | `RecordID` | `answer.id` | 前缀 A |
| UserID | `UserID` | `answer.userId` | 外键 → USER |
| QuestionID | `QuestionID` | `answer.questionId` | 外键 → QUESTION |
| SubmittedAnswer | `SubmittedAnswer` | `answer.submitted` | 学生提交原文（本次新增字段，最长 200） |
| IsCorrect | `IsCorrect` | `answer.isCorrect` | 0/1 |
| AnswerTime | `AnswerTime` | `answer.time` | |
| Duration | `Duration` | `answer.duration` | 0~3600 秒，超界截断 |
| SessionID | `SessionID` | `answer.sessionId` | 会话 ID |
| *扩展* | `Extra.WordID/Type/Source` | `answer.wordId/type/source` | 便于按词/题型统计 |

### 3.6 WRONG_WORD（说明书 8-6）

| 说明书字段 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- |
| WrongID | `WrongID` | `wrong.id` | 前缀 WW |
| UserID | `UserID` | `wrong.userId` | |
| WordID | `WordID` | `wrong.wordId` | |
| WrongCount | `WrongCount` | `wrong.wrongCount` | ≥1 |
| LastWrongTime | `LastWrongTime` | `wrong.lastWrongTime` | |
| FirstWrongTime | `FirstWrongTime` | `wrong.firstWrongTime` | |
| Mastered | `Mastered` | `wrong.mastered` | 与三次复习完成状态同步 |
| *扩展* | `Extra.Type/LastRightTime` | `wrong.type/lastRightTime` | 首次错题型、最近答对时间 |

### 3.7 TRAIN_PLAN（说明书 8-7）

| 说明书字段 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- |
| PlanID | `PlanID` | `plan.id` | 前缀 P |
| UserID | `UserID` | `plan.userId` | |
| CreateTime | `CreateTime` | `plan.createdAt` | |
| TrainType | `TrainType` | `plan.type` | `wrong→1` 错题巩固 / `level→2` 分级巩固 |
| QuestionList | `QuestionList` | `plan.questions` | JSON 题目快照（反规范化，说明书 4-1） |
| Status | `Status` | `plan.status` | 0 未开始 / 1 进行中 / 2 已完成 |
| FinishTime | `FinishTime` | `plan.finishedAt` | |
| *扩展* | `Extra.TypeLabel/WordIDs/Rate/EstimatedMin` | 同名字段 | 展示与统计 |

### 3.8 REPORT（说明书 8-8）

| 说明书字段 | 集合字段 | 代码字段 | 说明 |
| --- | --- | --- | --- |
| ReportID | `ReportID` | `report.id` | `R + YYYYMMDD + 用户后 4 位`，按天唯一 |
| UserID | `UserID` | `report.userId` | |
| CreateTime | `CreateTime` | `report.createTime` | |
| StartDate | `StartDate` | `report.startDate` | `YYYY-MM-DD` |
| EndDate | `EndDate` | `report.endDate` | `YYYY-MM-DD` |
| Progress | `Progress` | `report.progress` | 0~100，保留两位 |
| MasteredCount | `MasteredCount` | `report.masteredCount` | |
| WrongTotal | `WrongTotal` | `report.wrongTotal` | |
| AbilityLevel | `AbilityLevel` | `report.abilityLevel` | A/B/C/D |
| Warning | `Warning` | `report.warning` | 0/1 |
| *扩展* | `Extra.Level/Rate/SampleCount` | 同名字段 | 便于历史对比 |

> 报告在 `getReport` 时按天 upsert，符合说明书「报告为只读快照」的定位。

### 3.9 扩展表

| 表 | 关键字段 | 为什么说明书没有 | 没有它会怎样 |
| --- | --- | --- | --- |
| USER_WORD_STATE | UserID、WordID、State、ReviewStage、NextReviewAt、MasteredAt | 说明书只到「错题掌握」粒度，未覆盖 5/15/25 天复习 | 无法判断到期复习、无法驱动「已掌握」，PRD F3.4 失效 |
| QUIZ_SESSION | SessionID、Mode、Status、Questions、Answers、Attempts | 说明书用 ANSWER_RECORD.SessionID 分组，但没有会话实体 | 无法断点续考、无法「答错停留 + 阶段重练」、无法防重复结算 |
| CONFIG | GradeConfig、Rules、Versions、Notifications | 说明书面向业务数据，未含系统配置 | 分级权重、阈值、版本历史无处存放 |

---

## 4. 索引

说明书 5-2 的 13 个索引全部在 `server/schema.js` 中登记，并在云环境创建：

| 索引 | 表 | 字段 | 唯一 | 状态 |
| --- | --- | --- | --- | --- |
| PRIMARY | USER | UserID | 是 | CloudBase 主键 `_id` 天然唯一 |
| uk_user_phone | USER | Phone | 是 | **未创建**：演示账号无手机号，空值会让唯一索引冲突；接入手机号登录时再启用 |
| idx_user_class | USER | ClassID | 否 | 已创建 |
| idx_user_parent | USER | ParentID | 否 | 已创建 |
| uk_word_word | WORD | Word | 是 | 已创建 |
| idx_word_level | WORD | Level, Frequency | 否 | 已创建 |
| idx_question_word | QUESTION | WordID, Difficulty | 否 | 已创建 |
| idx_answer_user_time | ANSWER_RECORD | UserID, AnswerTime | 否 | 已创建 |
| idx_answer_question | ANSWER_RECORD | QuestionID | 否 | 已创建 |
| uk_wrong_user_word | WRONG_WORD | UserID, WordID | 是 | 已创建 |
| idx_wrong_mastered | WRONG_WORD | UserID, Mastered | 否 | 已创建 |
| idx_plan_user_time | TRAIN_PLAN | UserID, CreateTime | 否 | 已创建 |
| idx_report_user_time | REPORT | UserID, CreateTime | 否 | 已创建 |

补充索引（实现需要）：

| 索引 | 表 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- | --- |
| uk_user_username | USER | Username | 是 | 注册查重、按用户名登录 |
| uk_state_user_word | USER_WORD_STATE | UserID, WordID | 是 | 逐词状态唯一 |
| idx_state_review | USER_WORD_STATE | UserID, NextReviewAt | 否 | 取待复习词 |
| idx_session_user_time | QUIZ_SESSION | UserID, StartTime | 否 | 取最近会话 |

> 邮箱唯一性由应用层保证（注册前 `findByEmail` 查重）：演示账号 Email 为空，唯一索引会与空值冲突。

---

## 5. 关联关系与引用完整性

说明书 6-2 的 9 条外键，落地为**写入前引用校验 + 业务侧删除策略**：

| 外键 | 删除策略 | 代码实现 |
| --- | --- | --- |
| USER.ClassID → CLASS | SET NULL | `users.accountToRow` 允许 ClassID 空 |
| USER.ParentID → USER | SET NULL | 家长解绑时置空 |
| QUESTION.WordID → WORD | RESTRICT | 题目由词生成，词未发布不生成题目 |
| ANSWER_RECORD.UserID → USER | RESTRICT | 答题记录只增，不删除用户 |
| ANSWER_RECORD.QuestionID → QUESTION | RESTRICT | 同上；听力题（内置题库、无 WordID）不投影 QUESTION，属已知例外 |
| WRONG_WORD.UserID → USER | CASCADE | 用户注销时按 UserID 清理（暂未开放注销） |
| WRONG_WORD.WordID → WORD | CASCADE | 词被删除时同步删错题（`resetDemo` 走整表重建） |
| TRAIN_PLAN.UserID → USER | CASCADE | 同上 |
| REPORT.UserID → USER | CASCADE | 同上 |

`CLASS.TeacherID` 按说明书 6-2 的说明**不建外键**，由建班/换教师入口保证有效。

当前实现的引用检查点：

- 写入 `WRONG_WORD` 前，`WordID` 必须存在于 `WORD`（业务侧由错题生成路径保证）；
- 写入 `ANSWER_RECORD` 前，`QuestionID` 必须存在于 `QUESTION`（题目随会话沉淀，提交前已写入）；**例外**：听力题（type 3）来自内置题库、不落 `QUESTION`，其 `QuestionID` 形如 `L0xx`，可由 `mock/listen.js` 与答题记录 `Extra.Type=3` 双向追溯；
- 写入 `USER_WORD_STATE` 前，`WordID` 必须在 `WORD` 中。

因 CloudBase 无跨集合事务，删除类操作统一走「先删从表、再删主表」的顺序。

---

## 6. 与代码的对应关系

| 能力 | 文件 | 关键函数 |
| --- | --- | --- |
| 表结构、类型、约束、索引定义 | `server/schema.js` | `TABLES` / `INDEXES` / `validateRow` / `checkUnique` |
| 快照 ⇄ 行转换、分页读、差量写、迁移 | `server/repo.js` | `toRows` / `fromRows` / `readTables` / `writeDiff` / `init` / `reset` |
| USER 表读写 | `server/users.js` | `findByUsername` / `insert` / `save` / `updateLevel` |
| 账号、令牌、微信绑定 | `server/auth.js` | `loginWithPassword` / `registerAccount` / `bindOpenid` / `authenticate` |
| 状态容器（对业务层透明） | `server/store.js` | `load` / `save` / `flush` / `reset` / `bindAccount` |
| 建表、建索引 | CloudBase 控制台 / MCP | 11 个集合 + 16 个索引（见 §4） |

业务代码 `services/api.js` 只增加了两处写入逻辑，其余保持不变：

1. `logAnswer` 记录 `SubmittedAnswer`；
2. `getReport` 按天 upsert `REPORT` 快照。

---

## 7. 校验与异常处理

### 7.1 字段级

`schema.validateRow` 覆盖：必填、数值范围（Level 1~6、Frequency 1~3、Difficulty 1~5、Duration 0~3600、WrongCount ≥1、Progress 0~100）、枚举（Role / Status / IsCorrect / Mastered / TrainType / TrainStatus / AbilityLevel）、字符串长度上限。

### 7.2 唯一键

`schema.checkUnique` 在写前对 `WORD.Word`、`WRONG_WORD(UserID,WordID)`、`USER_WORD_STATE(UserID,WordID)` 做内存去重检查；`USER.Username` 由 `uk_user_username` 唯一索引 + 注册前查重双重保证。

### 7.3 错误码

| 码 | 触发 | 返回 |
| --- | --- | --- |
| 1001 | 写前校验失败、注册字段非法 | 具体字段错误，如「数据校验失败：WORD.Level 超过上限 6」 |
| 2001 | 集合写入失败 | 「WORD 写入失败：…」 |
| 3006 / 3007 | 用户名/邮箱重复 | 注册页字段级提示 |

### 7.4 一致性与回滚

- 写入顺序：先做全量校验（`validateAll`），通过后才开始逐表差量写；
- 每次请求失败时，内存中的 `baseline` 不更新，下一次请求仍以数据库中的旧值为基线，差量写会自动纠正；
- 单次请求的写入是「逐行 upsert」，不使用跨表事务；若中途失败，已写行不会回滚，但下一次 `flush` 会按最新快照补齐，属于最终一致（演示规模可接受，生产建议改为事务型数据库）。

### 7.5 迁移

`repo.init` 首次启动时：

1. 若 11 张表全空且存在旧快照 `pe_state/main`（schema=4），按说明书结构导入（`source=legacy`）；
2. 否则写入种子数据（`source=seed`）；
3. 已有表命中则直接读取（`source=existing`）。

迁移是幂等的：表非空时不会重复导入。

---

## 8. 已知差异与待办

| 项 | 现状 | 后续 |
| --- | --- | --- |
| `uk_user_phone` | 未创建（演示无手机号） | 接入手机号登录后启用唯一索引 |
| 外键 | 应用层校验，无数据库级 FK | 若改 MySQL，可直接执行说明书的 DDL |
| 事务 | 逐行写 + 最终一致 | 关键链路（答题提交）建议用事务或补偿任务 |
| 视图 | 说明书 3 个视图未实现（v_student_level / v_wrong_detail / v_class_report） | CloudBase 无视图，班级报表由 `classReport` 聚合；迁 MySQL 时补视图 |
| 题目沉淀 | 题目随会话生成，不单独维护题库 | 需要题库管理时改为 QUESTION 表驱动组卷 |
| `Extra` 字段 | 承载说明书未覆盖的展示字段 | 评审后可将常用字段提升为正式列 |
