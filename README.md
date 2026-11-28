<p align="center">
  <img src="docs/images/cover.png" alt="Codex Audit · 独立科研与工程审核" width="100%">
</p>

<p align="center">
  <a href="https://github.com/liaojingwu20041031/codex-audit/releases/latest"><img alt="版本" src="https://img.shields.io/github/v/release/liaojingwu20041031/codex-audit?color=167c75&label=release"></a>
  <img alt="平台" src="https://img.shields.io/badge/Windows-原生侧栏-546575">
  <img alt="技术栈" src="https://img.shields.io/badge/Svelte_5-TypeScript-167c75">
  <a href="LICENSE"><img alt="许可证 MIT" src="https://img.shields.io/badge/license-MIT-546575"></a>
</p>

<p align="center"><strong>让 Gemini 独立探索，让 GPT 核验建议，让 Codex 继续把工作做好。</strong></p>

Codex Audit 是 Antigravity 的原生中文持续审核侧栏。首次选择 Codex 主线程并发起审核，后续直接在原生聊天问最新进展、讨论想法、完善方案或要求定稿。Gemini 按需取证、独立判断；你确认定稿及对应 GPT 侧聊后转发，由 GPT 核验成立部分，再交回主线程执行。

**非官方社区插件**，与 OpenAI、Google 无隶属关系。所有审核和转发均由用户主动发起。

## 快速安装

1. 在 [Releases](https://github.com/liaojingwu20041031/codex-audit/releases/latest) 下载 `codex-audit-v0.2.0-windows.zip`。
2. 解压，打开 `codex-audit` 文件夹，双击 **`安装.cmd`**。
3. 在 Antigravity 的插件入口打开 **Codex 独立科研与工程审核**。更新已有安装后，请重新打开面板。

发布包已包含服务端依赖，**无需编译源码或运行 `npm install`**。需要 Node.js 22+；安装脚本优先使用系统 Node，否则尝试 Antigravity 内置运行时。非默认安装位置或内置运行时不可用时，请先安装系统 Node.js。

若已安装官方 `agy` CLI，也可按对应版本规范安装解压目录：

```sh
agy plugin validate --strict ./codex-audit
agy plugin install ./codex-audit
```

本机验收使用本地插件目录安装器，未将未安装的 `agy` CLI 记为已测试。

## 一次发起，后续直接聊天

1. **选主线程，核对工程。** Windows 和已运行的 WSL 来源合并显示；可更正工程路径。
2. **发起后，直接聊天。** 点击「开始独立审核」，在创建或复用的 Gemini 会话中自然提问；不必每次重开面板，也不用手填审核 ID。
3. **讨论定稿，确认转发。** 打开「定稿与转发」，核对全文和自动发现的 GPT 侧聊，确认后发送。

唯一的直接关联侧聊会自动选中；多个目标时由你选择。**新侧聊无需先转交一条消息**，重开后刷新目标即可重新发现。GPT 可反驳建议、补查证据，在本次确认覆盖的范围内直接下发主线程；超出授权时仍须询问。

> 已保存的草案、定稿和关联会持久保存在本插件数据目录，重启后可继续。升级旧版前仍需备份旧版内存定稿；编辑器里尚未保存的修改不算已持久保存。

## 两种起始角度，聊天中自由切换

| 方式 | 适合什么时候用 | 核验重点 |
| --- | --- | --- |
| **进展审核** | 想知道实际完成了什么，或怀疑主线跑偏 | 原始约束、数学与实现、实验基线、失败路线、实际证据 |
| **探索创新** | 有新设想，或需要寻找突破口 | 人工想法、跨域表达、可靠论文与开源路线、反例、最小验证实验 |

模式只是起始偏好，聊天中可自然融合审核、创新、数学讨论与方案完善，不强制每轮输出报告。人工意见支持 4000 字符。Gemini 会优先回应、核验或反驳，再结合工程证据延伸；充分取证且无需干预时，直接给出「🟢 无需干预」。

## 中文原生侧栏

一个 Gemini 审核会话始终关注一个明确主线程；同一主线程可以创建多个审核会话。已有会话卡片提示你回到 Antigravity 原生对话继续聊天；「新建独立审核会话」不要求删除或清理旧会话。多个会话时可切换当前会话及其独立候选。

<table><tr>
<td width="50%"><img src="docs/images/panel-light.png" alt="浅色主题的两模式审核面板"><p align="center">浅色 · 清楚的任务与行动层次</p></td>
<td width="50%"><img src="docs/images/panel-dark.png" alt="深色主题的两模式审核面板"><p align="center">深色 · 跟随宿主主题</p></td>
</tr></table>

![多个审核会话与独立草案](docs/images/panel-sessions.png)

以上图片使用合成线程和模拟宿主渲染，**不是原生客户端截图**，不含真实会话或科研数据。原生面板与真实转发分别按实际测试记录验收。

## 每次审核，尽量少打扰

- **按需取证。** 面板发送短指令，Gemini 通过只读工具获取任务、进展、Git 变更和指定文件，不把整份日志塞进对话。
- **跟住最新要求。** 优先查找近期用户纠偏；长原话支持分页，不让大工具输出遮蔽当前目标。
- **一条主线，多个独立审核会话。** 默认复用最近使用的会话，也可直接新建另一会话；旧会话和各自的草案仍保留，可在面板切换。
- **子代理按需展开。** 先看花名册与有证据的异常，再读取明确关联的子代理现场。
- **支持普通、未首次提交的 Git 与非 Git 工程。** 不把未跟踪文件冒充 Git Diff，也不把 HEAD 相同当作源码未变化。
- **确认后才转发。** 版本、目标与全文一致才发送；已发送或送达未知的版本在插件重启后仍防止重复发送。

## 隐私与边界

插件不修改 Codex 会话或科研工程，不提供任意终端执行、任意目录读取或向主线程直接注入消息的模型工具。默认排除 `.env`、认证文件和私钥，校验实际路径及符号链接边界，并脱敏常见凭证。

运行状态只保存必要的主线程/来源/工程/审核会话关联、取证游标，以及你或 Gemini 主动保存的候选正文、版本和转发状态；不复制原始 JSONL 会话归档。没有后台轮询、自动模型调用或独立调度服务。

点击「开始独立审核」后，所选证据会交给 **Antigravity 的模型服务**处理，本地准备不代表本地推理。插件不需要单独配置模型 API Key，也不能收回宿主其他工具已有的权限。

用户在面板确认版本与目标后转发，或本人在 GPT 侧聊明确粘贴、修订并要求处理，即可进入内容核验。GPT 无需读取本地确认凭据或匹配哈希；旧版正文中的此类要求不再适用。发送端仍校验目标、版本、全文并防止重复发送。日志或模型自述不能替代用户本人的明确指示。

## 兼容与实测

| 项目 | 验证状态 |
| --- | --- |
| Windows 原生 Codex 会话、工程取证 | 已在本机验证 |
| Antigravity 原生面板 | 已在桌面版 2.35.2 打开并由用户操作 |
| 自动发现当前主线程对应侧聊 | 官方关联查询及桌面身份核对已实测 |
| 用户确认 → GPT 接收 → 回传主线程 | v0.1.0 已用「测试传达」完成一次真实传输闭环；当时包含现已取消的凭据/双哈希门槛 |
| v0.2.0 多会话、重启续审、草案持久化及转发防重 | 集成与合成 UI 通过；旧关联真实只读恢复通过；用户已实测插件重载后原 Gemini 聊天直接续审，完整多会话与定稿闭环仍待实测 |
| 科研内容的审核质量、真实修改执行 | 不以传输测试代替，须按任务核验 |
| WSL2 | 基本支持已实现；完整真实审核仍待实测 |
| 其他平台及客户端版本 | 不作为首版已验证支持范围 |

运行目标为 Node.js 22+，本机检查使用 Node.js 24。Codex 关联查询依赖匹配版本 App Server 的 `attachedToThreadId`；接口不可用时明确提示。详见[验收记录](docs/acceptance.md)与[技术说明](docs/technical-guide.md)。

## 卸载与开发

从解压的发布目录运行：

```sh
node install.mjs --uninstall
```

只清理本插件拥有的安装目录，保留用户状态、其他插件、技能、CASS 和汉化。系统没有 Node 时可用 `安装.cmd --uninstall` 尝试宿主运行时。

开发使用单一 TypeScript 栈：Svelte 5、Vite、官方 MCP SDK 与 MCP Apps SDK、Lucide、原生 CSS。

```sh
npm ci
npm test
node tests/ui-smoke.mjs
node scripts/install.mjs
```

源码在 `src/`，构建产物在 `dist-plugin/`。运行状态使用官方 `PLUGIN_DATA`，不写入源码仓库。提交问题时请使用合成或脱敏材料，**不要上传原始会话、科研数据、密钥或本地确认凭据**。

MIT License。复用组件及许可证声明见 [NOTICE.md](NOTICE.md)；发布包另附依赖许可证。
