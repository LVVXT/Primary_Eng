# 词阶 · 小学英语词汇分级拓展系统（微信小程序）

> 一个把「分级词表 → 分级测试 → 自动错题 → 针对性训练 → 学情报告」串成闭环的小学英语词汇小程序。
> 全量模拟数据，可直接用微信开发者工具打开运行；数据层与视图层完全分离，替换接口即可对接真实后端。

---

## 一、功能范围与优先级

PRD 六大模块 18 个功能点全部落地，优先级沿用 PRD 3.1 定义（P0 闭环必需 / P1 本期交付）。

| 模块 | 功能点 | 优先级 | 页面 | 实现状态 |
| --- | --- | --- | --- | --- |
| F1 用户管理 | F1.1 注册登录（微信授权 + 角色 + 绑定码） | P0 | P01 | ✅ 三码校验、错误码 1002 |
| | F1.2 角色管理（路由由服务端返回） | P0 | 全局 | ✅ route / permissions 由接口下发 |
| | F1.3 班级与家长关联 | P0 | P01 / P12 | ✅ 邀请码、学生绑定码、监护人同意 |
| F2 词汇分级 | F2.1 词汇录入维护 + CSV 批量导入 | P1 | P09 | ✅ 查重、格式校验、逐行报错 |
| | F2.2 分级规则配置（可视化 + 版本） | P1 | P10 | ✅ 权重滑块、实时预览、版本记录 |
| | F2.3 审核与发布 | P1 | P11 | ✅ 通过 / 驳回（必填原因）/ 批量通过 |
| F3 词汇学习 | F3.1 展示与发音 | P0 | P03 | ✅ 一屏一词、级别切换、发音降级 |
| | F3.2 分级测试（10 词 × 3 阶段 = 30 题、答错停留重答、阶段错题重练、错词卡片） | P0 | P04 / P05 | ✅ 80% 升级、断点续考、幂等提交 |
| | F3.3 学习进度记录（四态状态机） | P0 | 全局 | ✅ 未学习 / 学习中 / 待复习 / 已掌握 |
| | F3.4 掌握与复习节奏（5 / 15 / 25 天三次复习） | P0 | P03 / P13 | ✅ 未到期不推进、答错清零、可取消掌握 |
| F4 错题整理 | F4.1 自动采集 | P0 | 全局 | ✅ 按（学生, 词汇）唯一，次数累加 |
| | F4.2 归类（按词 + 按题型） | P0 | P06 | ✅ 掌握状态 + 题型双筛选 |
| | F4.3 错题重练 | P0 | P07 | ✅ 复用判题，答对置已掌握 |
| F5 针对性训练 | F5.1 方案生成（权重排序） | P1 | P07 | ✅ 0.6/0.4 指数衰减，≤10 题 |
| | F5.2 内容推送（首页任务卡） | P1 | P02 | ✅ 站内任务卡；订阅消息留接口 |
| | F5.3 训练记录 | P1 | P07 | ✅ 状态流转 + 正确率回流报告 |
| F6 数据统计 | F6.1 学习进度报告 | P1 | P08 | ✅ 五项指标 + 7 天趋势 |
| | F6.2 能力评估 A/B/C/D | P1 | P08 | ✅ 阈值表命中即返回 + 预警 |
| | F6.3 数据导出 | P1 | P12 | ✅ CSV 生成（演示复制剪贴板） |

**页面（12 页 PRD 页面 + 「我的」+「学习日历」）**：P01 登录、P02 首页、P03 学词、P04 测试、P05 结果、P06 错题本、P07 训练、P08 报告、P09 词库、P10 分级配置、P11 审核、P12 班级学情、P13 学习日历、Mine 我的。

**角色路由**（由接口 `route` 字段决定，前端不做角色判断）：

| 角色 | 首页 | tabBar |
| --- | --- | --- |
| 学生（1） | /pages/home/home | 首页、学词、错题本、报告 |
| 教师（2，含 isAuditor 审核位） | /pages/class/class | 班级、词库、配置、我的 |
| 家长（3） | /pages/report/report | 孩子报告、我的 |

---

## 二、目录结构

```
├── app.js / app.json / app.wxss      # 全局入口与设计令牌（见 design.md）
├── design.md                          # 页面开发规范（配色/排版/组件/交互）
├── mock/                              # ① 模拟数据（只读内容库）
│   ├── words.js                       # 1~6 级 72 词 + 6 条待审词
│   ├── users.js                       # 三种角色、班级、班级学情
│   ├── config.js                      # 分级参数、阈值、能力等级文案
│   └── seed.js                        # 组装可读写状态快照（错题/答题/训练）
├── services/                          # ② 业务接口层（页面唯一入口）
│   ├── config.js                      # 运行形态开关（useCloud / envId / 函数名）
│   ├── cloud.js                       # wx.cloud.callFunction 适配层
│   ├── request.js                     # 本地模式响应包 + 模拟延迟
│   ├── api.js                         # 35 个业务方法（本地实现 / 云端转发同一份）
│   └── question.js                    # 题目构造（中→英 / 英→中 / 拼写）
├── utils/                             # ③ 纯函数
│   ├── level.js                       # 分级公式（6.1，含归一化修正）
│   ├── judge.js                       # 答案归一化与判题（6.3）
│   ├── train.js                       # 训练权重（6.6）
│   ├── review.js                      # 掌握判定与复习节奏（5/15/25 天，纯函数）
│   ├── store.js                       # 本地状态持久化
│   ├── globe.js                       # 首页星云球渲染器（正十二面体，canvas 2d）
│   ├── audio.js                       # 发音（含降级）
│   └── format.js / system.js
├── cloudfunctions/pe-api/             # ④ 云函数后端（action 路由 + CloudBase 快照）
│   ├── index.js                       # 入口：ping / 35 个 action
│   ├── server/store.js                # 云端状态容器（集合 pe_state）
│   ├── server/request.js              # 云端请求适配层
│   └── lib/                           # 由 scripts/sync-cloud.js 从 services/utils/mock 生成
├── components/                        # ⑤ 通用组件
│   ├── nav-bar / tab-bar / icon       # 自定义导航、角色化 tab、CSS 线性图标
│   ├── ring / trend-chart             # 环形正确率（CSS）、7 天柱状趋势（CSS）
│   └── sheet                          # 底部弹层
├── scripts/                           # ⑥ 校验 / 同步脚本
│   ├── verify.js                      # 结构静态校验
│   ├── check.js                       # 业务回归（62 项）
│   └── sync-cloud.js                  # 把业务代码同步进云函数
└── pages/                             # ⑦ 14 个页面（含学习日历）
```

**数据流（本地模式）**：`mock（内容） → seed（快照） → store（wx storage） → api（业务规则） → 页面`
**数据流（云端模式，默认）**：`页面 → api（转发） → 云函数 pe-api → lib/api（同一份业务规则） → CloudBase 集合 pe_state`

页面里没有任何硬编码文案数组或词表，全部来自 `api` 返回。

---

## 三、核心规则落地位置

| PRD 规则 | 实现位置 | 说明 |
| --- | --- | --- |
| 6.1 分级公式 | `utils/level.js#computeGrade` | 原式与「上下界归一化」双实现，P10 可切换 |
| 6.2 学习状态机 | `utils/review.js` + `services/api.js#applyCorrect/applyWrong` | 首次答对→待复习排 5 天；到期答对推进 1 次；答错清零并写错题本 |
| 复习节奏与掌握 | `utils/review.js#markCorrect/markWrong` | 5 / 15 / 25 天三次复习，全部完成才 state=3；未到期答对不推进 |
| 6.3 判题归一化 | `utils/judge.js#normalize` | 6 步处理；选择题按选项 ID 比对 |
| 6.4 测试与升级 | `services/api.js#quizStart/finishSession` | 固定 10 题、≥80% 升 1 级、封顶 6 级 |
| 6.5 错题生成 | `services/api.js#applyWrong/syncWrong` | 按词唯一、次数累加；掌握标记与词状态（三次复习）保持一致 |
| 6.6 训练权重 | `utils/train.js#weightOf` | `0.6×min(错次,5)/5 + 0.4×e^(-Δt/7)` |
| 6.7 指标口径 | `services/api.js#buildStats` | 进度分母随级别变化，正确率取近 7 天 |

---

## 四、运行与演示

1. 微信开发者工具导入本目录（AppID 已配置为 `wx13a7cf15941fb83e`，可用测试号）。
2. 首次打开进入 P01 登录页，点「填入演示码」自动填充后登录：

| 角色 | 绑定码 | 可体验 |
| --- | --- | --- |
| 学生 | `A7K2P9QX` | 学词、测试、结果、错题本、训练、报告 |
| 教师 | `TCH-3021` | 班级学情、词库维护、分级配置、审核发布 |
| 家长 | `STU-8821` | 孩子报告（只读，无训练入口） |

3. 「我的 → 切换角色」可随时切换三种视角；「重置演示数据」恢复初始状态。

---

## 五、云端部署（默认形态）

| 项 | 值 |
| --- | --- |
| 云开发环境 | `pri-eng1-d5gujvaghe0a24986`（别名 pri-eng1，ap-shanghai） |
| 所属应用 | `wx13a7cf15941fb83e` |
| 云函数 | `pe-api`（Nodejs18.15 / 256MB / 超时 20s / 入口 index.main） |
| 数据库 | 集合 `pe_state`，单文档 `main`（schema 4） |

**部署流程**

```bash
node scripts/sync-cloud.js          # 1. 同步 services/utils/mock 到 cloudfunctions/pe-api/lib
# 2. 上传云函数：微信开发者工具右键 cloudfunctions/pe-api → 上传并部署（云端安装依赖）
#    或 CloudBase CLI：tcb fn deploy pe-api -e pri-eng1-d5gujvaghe0a24986
```

首次调用任一接口会自动写入种子快照，无需手工导入数据。

**切回本地演示**：把 `services/config.js` 的 `useCloud` 改成 `false`，数据回到 `wx storage`，页面零改动。

**接口形态**：`wx.cloud.callFunction({ name: 'pe-api', data: { action, payload } })`，返回 `{ code, message, data, action, ts }`；`action` 与 `services/api.js` 方法名一致（35 个），另有 `ping` 用于连通性检查。

---

## 六、手机上使用（体验版 / 正式版）

上传只是把代码放到微信后台，手机上要能看到，还必须在公众平台把开发版本「选为体验版」或「发布」。

### 6.1 体验版（自己与同事用，1 分钟）

1. **上传**：开发者工具右上角「上传」→ 版本号填 `1.1.0`、备注填「云开发版」→ 上传。
   - 上传前确认 `services/config.js` 的 `useCloud = true`（当前已是），否则手机端走本地 storage，看不到云端数据。
2. **选为体验版**：[mp.weixin.qq.com](https://mp.weixin.qq.com) → 用小程序管理员微信登录（appid `wx13a7cf15941fb83e`）→ 左侧「管理 → 版本管理」→「开发版本」找到刚上传的版本 → 点「选为体验版」。
3. **扫码打开**：同页「体验版」区域出现二维码 → 微信扫一扫 → 直接进入小程序。
4. **给别人用**：「成员管理 → 体验成员」添加对方微信号（体验成员上限 15 人，开发者本人无需添加）。

> 体验版不需要审核、不需要备案，但每次上传新版本都要重新「选为体验版」一次。

### 6.2 正式版（所有人可搜到）

1. 先完成 **小程序备案**（公众平台「设置 → 基本设置 → 小程序备案」，未备案无法提审）。
2. 「版本管理 → 开发版本 → 提交审核」，类目建议「教育 → 教育信息服务」。
3. 审核通过后点「发布」，即在微信「搜一搜」可搜到，也可生成小程序码分发。

### 6.3 手机上看报错

- 体验版/开发版：右上角「···」→「打开调试」→ 退出重进 → 出现 vConsole，可看 `console` 与云函数返回。
- 云函数日志：云开发控制台 → 云函数 → `pe-api` → 日志（需先开通日志服务，会产生用量）。
- 页面白屏、一直 loading：先看 vConsole 里有没有 `cloud.init` 的 `invalid env`，说明当前 appid 与云环境不匹配。

### 6.4 手机端常见问题

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 扫码提示「无体验权限」 | 不是体验成员，或扫的是旧二维码 | 加体验成员 / 重新选为体验版后扫新码 |
| 一直停在登录页、点登录无反应 | 云函数未部署或环境 ID 不对 | 调 `ping` 确认 `code=0`，核对 `services/config.js` |
| 数据与模拟器不一致 | 云端是同一份 `pe_state`，两边共用 | 属正常；重置在「我的 → 重置演示数据」 |
| 星云球不显示 | 基础库过低（canvas 2d 需 ≥ 2.9.0） | 公众平台「设置 → 基本设置」把最低基础库设为 2.9.0 以上 |
| 首页顶部被胶囊挡住 | 非标准屏宽 | 已按胶囊位置动态留白，若仍遮挡请反馈机型 |

**演示登录码**：学生 `A7K2P9QX`、教师 `TCH-3021`、家长 `STU-8821`；任一角色登录后可在「我的 → 切换角色」切三视角。

---

## 七、自检

```bash
node scripts/verify.js      # 结构与语法：页面四件套、usingComponents、组件声明、WXML 标签/插值/引号、WXSS、JS
node scripts/check.js       # 业务回归：复习节奏、星云取词、取消掌握、学习日历（62 项断言）
node scripts/check-docs.js  # 文档一致性：PRD/README/design 与代码（页面数、接口数、环境 ID、规则）对齐（22 项）
```

`verify.js` 会按开发者工具的解析规则检查：页面四件套是否齐全、`usingComponents` 路径能否解析（相对/绝对）、组件是否声明 `component: true`、WXML 标签闭合、插值配对、属性引号重复、WXSS 花括号、JS 语法。

`check.js` 直接跑数据层：首次学习排 5 天、未到期不推进、三次复习（15 / 25 天）后才掌握、答错清零、星云固定 10 词且待复习优先、取消掌握回到待学列表、日历按天高亮与连续天数。

云端连通性（部署后执行一次）：

```bash
tcb fn invoke pe-api -e pri-eng1-d5gujvaghe0a24986 --params '{"action":"ping"}'
```

预期返回 `code=0`、`actionCount=36`、`env=pri-eng1-d5gujvaghe0a24986`。

> 若改动过目录结构（例如删掉或重命名组件）后工具仍报「未找到组件」，那是 IDE 的编译缓存未刷新：
> **工具 → 清缓存 → 全部清除**，再按 `Ctrl+B` 重新编译；仍不行则完全退出工具后重开项目。

---

## 八、对接真实接口

只需把 `services/request.js` 的 `mockAdapter` 换成 `wx.request`，保持响应包 `{ code, message, data }`：

```js
// services/request.js
function request(handler, option) {
  if (USE_REAL_API) {
    return wx.request({ url: BASE_URL + path, method, data, header }).then(...)
  }
  return mockRequest(handler, option)  // 现有模拟实现
}
```

页面、组件、算法层零改动。`mock/` 目录可直接移除。

---

## 九、已知限制（与 PRD 的偏差，均已显式标注）

| 项 | 现状 | 原因 / 后续 |
| --- | --- | --- |
| 真人发音 | 未接入音频文件，`audio.js` 以 900ms 模拟播放并提示「演示环境」 | PRD 10.5 要求真人发音或授权 TTS，接入后仅替换 `word.audio` |
| 订阅消息推送 | 仅站内任务卡，未调 `wx.requestSubscribeMessage` | 需小程序后台模板 ID，`FEATURE_FLAGS.subscribeMessage` 预留 |
| 数据导出 | 生成 CSV 并复制到剪贴板 | 真实环境返回 24h 签名下载地址（接口字段已按此返回） |
| 家长多孩 | 单值 `ParentID` | 与 PRD R4 一致，后续加关联表 |
| 角色切换 | 演示环境可自由切换 | 真实环境由服务端签发 token，前端不判断角色 |
| 复习提醒 | 仅在进入小程序后按 `nextReviewAt` 计算到期与连续天数 | 真实环境需配合订阅消息或服务端定时任务推送提醒 |
