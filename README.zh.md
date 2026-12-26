<p align="right"><a href="README.md">English</a> · <a href="README.ja.md">日本語</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
  <img src="assets/readme/hero-light.png" width="100%" alt="Said Today：把今天对 Claude Code、Codex、ChatGPT 说的话写进今晚的日记。一盘磁带，标签写着 SIDE A · SAID TODAY · 12/09，编号 04；窗口里先是当天的索引，2 段对话、4 条消息，下面是第一段对话">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-dark.svg">
  <img src="assets/readme/demo-light.svg" width="100%" alt="Said Today 的三步：写入前的预览，按日记里的样子显示这一天，密钥已经去掉；日记里的 Said today 一节，先是当天对话的索引，再是每段对话一个折叠块；展开一段对话，每句前面是时间，AI 回复的末尾片段排在下面">
</picture>

Said Today 每晚把你今天对本机 Claude Code、Codex 打的字写进当天的日记。ChatGPT 从你下载的导出文件里读，网页版读不了。密钥、密码、邮箱地址和银行卡号在写入之前就会被替换掉。开启来源前，插件不会读取任何记录。点左侧功能区的对话气泡图标，或前往 *设置 → Said Today* 开启来源。如果取消了从图标打开的首次预览，当天还可以再点这个图标重新预览。

## 和别家的区别

| | Said Today | 会话存档类（Claude Sessions、Codex Session Archive、Claude Code Sync…） | 导入类（Nexus AI Chat Importer…） |
|---|---|---|---|
| 单位 | **按天**，写进你已有的日记 | 每个会话一篇 | 每段对话一篇 |
| 收什么 | **你打的原话**，逐字，每条带时间，还可以附上上一条 AI 回复末尾的片段（约 120 字）。忙的一天按固定规则挑出 10 条（条数可改）；索引照样列出当天每一段对话 | 整段记录，含工具调用 | 整段记录 |
| 来源 | **Claude Code、Codex、ChatGPT 导出合在一起** | 各管一家 | 只有网页版导出 |
| Codex 的压缩日志（`.jsonl.zst`，一台 Codex 机器上占大多数） | 读 | 多数跳过 | — |
| 要不要密钥或账号 | **不要** | 不要 | 不要 |
| 联网 | **不联**。打包产物里没有任何网络调用，CI 发现就报错。设置页的反馈链接会用浏览器打开 GitHub | 不一 | 不一 |

它不是存档，是一份看得下去的“我今天要过什么”，打过码，一年后翻开还能看。

## 安装

上架前：从 release 下载 `main.js`、`manifest.json`、`styles.css` 放进 `<库>/.obsidian/plugins/said-today/`，重载 Obsidian，启用 **Said Today**。需要 Obsidian 1.13 以上，仅电脑端。

## 读取库外的哪些文件

插件只在电脑上运行，用 Node 的文件系统**只读**下面这些文件夹，只往你的日记里写。每个来源默认关闭；第一次打开时会弹出一页，列出下面每个文件夹，由你逐个勾选。

| 路径（可改） | 为什么 | 权限 |
|---|---|---|
| `~/.claude/projects/**/*.jsonl` | Claude Code 的会话日志。只留你打的 `user` 记录（加上 AI 干活时你插的话，Claude Code 把它们存成 `queued_command` 附件）；工具结果、系统注入的提醒、压缩摘要、子代理的话都跳过。可以保留上一条 AI 回复末尾的片段作为上下文。 | 只读 |
| `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` 与 `.jsonl.zst`、`~/.codex/archived_sessions/` | Codex 的会话日志。只读首行 `thread_source: user` 的线程，审查、子代理和 `codex exec` 跑的线程（脚本或别的 AI 派的）不读。压缩日志优先用 Obsidian 内置 Node 的 zstd 解，没有时用打包进来的 [fzstd](https://github.com/101arrowz/fzstd)（MIT）。 | 只读 |
| 你指定的一个文件夹，放 ChatGPT 导出的 ZIP 或解压后的文件夹 | 官方导出（设置 → 数据控制 → 导出数据）。只留 `author.role = user` 的消息，还可以附上上一条 AI 回复末尾的片段作为上下文。文件夹里有多个账号的导出时，按 `user.json` 里的邮箱选一个。 | 只读 |
| `<库>/.obsidian/plugins/said-today/data.json` | 你的设置、上次跑到哪一天，以及每个日志文件的大小、修改时间和它包含哪些天，用来跳过没变的文件。**这里不存任何原话。** 文件读不出来时，覆盖前会在旁边留一份副本 `data-unreadable-<日期>.json`。 | 读写 |

不往外发任何东西：代码里没有 `fetch`、`requestUrl`、`XMLHttpRequest`，CI 里一旦出现就构建失败。

## 写成什么样

先是一份索引：当天每段对话一行，带编号、时间段、应用和你发了几条，没有重点被挑中的对话也列上，再忙的一天也能一眼想起来。然后每段对话一个可折叠的 callout，标题先是对话名，再是应用和时间段；里面一句话一条，只有时间和你的原话。开启上下文后，即使你连着发了好几条消息，同一条 AI 回复的末尾片段也只显示一次。过了午夜打的字会标出来。没起名的对话用你在里面说的第一句话的开头几个词，太长的标题会截短。原话里的 `[[链接]]`、`#标签` 和 HTML 都会转义，日记不会凭空多出链接或标签。

只用普通 Markdown 和 Obsidian 自带的 callout，换个编辑器、在手机上看都一样。callout 上带着 `said-today` 和应用名两个元数据，Obsidian 本身不理会；装着插件时，插件的样式表靠它给标题上色、收紧间距、把 AI 回复片段排成正体的浅色小字、按应用换图标。窗格窄的时候，标题和索引会自动换行。

```markdown
## Said today

> [!abstract|said-today index]+ 2 conversations · 6 messages
> 1. **10:00 – 01:30 (next day)** Garden plan · *Claude Code · 4 messages*
> 2. **10:00 – 10:01** Bread starter · *ChatGPT · 2 messages*

> [!abstract|said-today claude]+ Garden plan · *Claude Code · 10:00 – 01:30 (next day)*
> - **10:00** Help me plan the tomato beds
>     - *Claude Code: Sure. Two beds should do. Which varieties?*
> - **10:02** Cherry and Roma, my key is [key removed]
> - **10:05** also add basil
> - **01:30** (next day) what is this plant? [image]

> [!abstract|said-today chatgpt]+ Bread starter · *ChatGPT · 10:00 – 10:01*
> - **10:00** How do I keep a sourdough starter alive?
>     - *ChatGPT: Feed it daily with equal flour and water.*
> - **10:01** Can I keep it in the fridge?
```

更想要一条按时间平铺的清单？把 **Layout** 切到 *Timeline*，每行会写上应用和对话名。对话可以默认折叠，索引可以开关（新装默认开；从 0.3.0 及更早版本升级上来的默认关，日记保持你熟悉的样子，原来那行概览照旧），原话外面的引号跟界面语言走（中文、日文、韩文用「 」，其他不加），也可以固定选一种。

## 设置

想在授权任何文件夹之前先看看效果，运行 **Said Today: See a sample preview**（文件夹页面上也有这个按钮）。它只展示虚构的日志，按日记里真实的样子渲染出来，不写入任何笔记。

1. **设置 → Said Today → Sources。** 打开 Claude Code、Codex 或 ChatGPT。第一次打开任一开关会弹出“读取库外哪些文件夹”的页面，勾选你允许的。在这之前不碰库外任何文件夹；打开之后，每个来源下面显示它的文件夹和找到多少个日志。点 **Review**（或运行命令 **Review folders read outside the vault**）可以再打开那一页。
2. **When。** 每天几点跑（默认 23:30，Obsidian 开着时；之后到这一天结束前说的话，在一天结束时补上）、要不要补漏跑的日子、时区（空着跟系统）、一天从几点开始（默认 04:00，所以凌晨 1 点说的话算前一天晚上）。
3. **Daily note。** 文件夹、日期格式、模板都取自自带的 **Daily notes** 核心插件。可以指定写在哪个标题下，不指定就在文末加一节 `## Said today`。还有版式（按对话或按时间）、对话是否默认折叠、当天索引、引号、只挑重点还是全部、每天几条、每条最长多少字、要不要附上上一条 AI 回复末尾的片段。
4. **Filters。** 要跳过的消息开头、只表示“继续”的回复（不算进重点）、要跳过的会话标题开头，后者用在别人借你的账号跑的会话上。
5. **Redaction。** 默认开。可以加自己的规则，一行一个正则，也可以写成 `pattern => replacement`。

命令面板里运行 **Said Today: Write today** 立刻试一次，或用 **Write a chosen day** 写更早的某天。

<img src="docs/screenshots/settings.png" width="900" alt="设置里的 Sources：Claude Code、Codex、ChatGPT 各自的文件夹和找到的日志或导出数，ChatGPT 账号，以及查看库外读取文件夹的 Review 按钮">

## 跑一次会发生什么

1. 读当天启用的来源（Codex 的日志还会往前多看 14 天，因为线程按开始那天归档）。
2. 只留你自己的话。去掉提醒、定时任务提示词、工具输出、压缩摘要、子代理的话、整条都是贴进来的文档的消息；很长的粘贴材料只留开头。十分钟内改了再发的保留最后一版；分叉会话里的复制不重复。
3. 挑重点，默认每天 10 句：要你记下来的（“记一下”）、做决定的（“以后”“不要”“就用”）、说喜欢或不满的、真正的提问。“好的”“继续”这类回复、只有链接的、粘贴的长文和命令都不要；同一段对话最多 3 句，别的对话也有可选的时候不多占。规则是固定的中英日关键词，在本机跑，不经 AI 改写或排序。把 **What to keep** 切到 *Everything* 就是全部列出。
4. 打码：OpenAI、Anthropic、Google、AWS、GitHub、Slack、Stripe、Hugging Face、npm、GitLab、Groq、xAI、SendGrid 密钥和 Telegram 机器人 token，JWT，私钥块（缺了结尾也认），数据库连接串，链接里的密钥（`?token=`），`Authorization` 请求头，`API_KEY=`、`CLIENT_SECRET=`、“密钥是”这类名字后面的值，密码（也认 `pw`、`pass`、`passphrase`、密码、パスワード、暗証番号，带不带引号都行），邮箱，银行卡号（用 Luhn 校验），中国身份证号和手机号，美国、日本电话和带国家码的号码，以及你自己的规则。长消息先打码再截短。IP 地址、没加引号的多个单词口令认不出来，需要时自己加规则。
5. 显示预览。自己运行命令时直接打开；到点自动跑的和补漏的只在状态栏提示，点击后才打开，不点就不写，7 天后不再提示。从预览写入过的日子，后来又说了话，也只在状态栏再提示一次。**Note** 按日记里的样子渲染这一节，**Entries** 一条一行。两种视图里每处替换都标黄，在 Entries 里点 × 可以把某条去掉。同一天已经开着一个预览时，不会再弹第二个。如果那天这一节写进去之后你手动改过，预览会先提醒再替换；关了预览时，这样的日子不写。打码可以关，关了会一直提醒。
6. 写进当天日记的 `<!-- said-today:start -->` 和 `<!-- said-today:end -->` 之间；日记不存在就按你的模板新建。标记外的内容一个字节都不动，重跑只替换这一段。某个来源读不到，或只读到一部分时，这一段末尾写一行说明是哪个、为什么；关了预览时，日记里已有的这一段会原样保留。

<img src="docs/screenshots/preview.png" width="900" alt="示例预览的 Note 视图：四段对话的索引，下面每段对话按日记里的样子显示，“[key removed]” 标黄">

## 常见问题

**ChatGPT 怎么导出？** 在 ChatGPT 里：设置 → 数据控制 → 导出数据。邮件里会收到链接，把 ZIP 下载到你在插件里指定的文件夹。新版导出会把对话拆成 `conversations-000.json`、`-001.json`……，拆分和单个 `conversations.json` 都能读；两次导出有重叠时，同一条消息也不会写两次。

**为什么只在电脑上？** 日志在你用这些工具的那台电脑的 `~/.claude` 和 `~/.codex` 里，手机上没有。插件写出来的日记会像普通笔记一样同步到手机。

**为什么某天写着 “Not read: Codex (folder not found)”？** 设置里的文件夹在这台电脑上不存在。检查路径（设置页会显示每个文件夹里有多少日志），或者把那个来源关掉。

**为什么少了一天，或少了我记得说过的一句？** 那天跑了吗？Said Today 只在到点时 Obsidian 开着才跑；窗口被别的窗口完全挡住或最小化时，系统会暂停它的计时，窗口再露出来时才跑。漏掉的日子下次启动最多补 7 天；开着“写入前预览”时，它们在状态栏里等你点开；更早的用 **Write a chosen day**。那句话也可能被过滤了：以 `<` 开头的、系统提醒、定时任务提示词、压缩摘要、子代理里的消息都不算你说的。Codex 里不是你开的线程（审查、子代理、`codex exec`）是故意跳过的。

**为什么写更早的某天会慢？** 只有在那天开始之前就没再改过的 Claude Code 日志才能跳过，所以写上周的某天要把从那天起改动过的日志都读一遍。第一次读完后，插件会记住每个没变的文件包含哪些天，下次直接跳过。写今天只读今天改过的日志。Obsidian 窗口被其他窗口挡住时，系统也会把插件放慢，但仍会跑完。

**被打码的那条能找回原文吗？** 不能。插件不存任何原话，日记是唯一的输出。真要原文，跑之前在设置里把打码关掉，预览上会一直有提醒。

**会改我日记里的其他内容吗？** 不会。只写两个标记之间。如果你把标记删了，下次会在文末追加新的一段，不会动别的。

## 开发

```bash
npm install
npm test        # Node 自带的测试器，跑 tests/fixtures 下的自造样本
npm run lint    # eslint-plugin-obsidianmd，另按目录扫描器的类型环境再跑一遍，加 stylelint
npm run build   # tsc 再 esbuild → main.js
```

`tests/fixtures` 下的样本都是编的，用 `node tests/fixtures/build.mjs` 重新生成。请不要加真实日志。

## 许可

MIT。

<details>
<summary><b>让你的 AI agent 调用</b></summary>

[`skills/said-today/`](skills/said-today/) 说明了 agent 可以调用的命令和读写的文件格式。
把这个文件夹复制到 Claude Code 的 `~/.claude/skills/` 或 Codex 的 `~/.codex/skills/`。
在 Obsidian 桌面版的「设置 → 通用」中启用命令行界面。

</details>

<details>
<summary><b>遇到问题？</b></summary>

遇到问题？先看[常见问题](#常见问题)。那里没有答案，就在“设置 → Said Today”最下面点“报告问题”。它会打开 GitHub 的问题表单，插件、Obsidian 和系统版本已经填好，你再写上怎么操作会出现这个问题。不要贴真实的对话内容，编一句话，或者截图时把文字遮住就够了。

</details>
