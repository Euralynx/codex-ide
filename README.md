# Codex IDE

F**k Agent Window.

我不明白为什么所有的Agent都喜欢愚蠢的Agent Window式的许愿机。本项目旨在优化 VS Code 中的 Codex 扩展，让其辅助你创作而非愚蠢的许愿。

[English](#features) · [简体中文](#功能) · [Releases](https://github.com/Euralynx/codex-ide/releases/latest)

## Features

Version 0.5.8

### Inline diff review

Codex changes appear directly in the source file. Green marks additions and red marks deletions. Deleted lines follow the editor’s word wrap setting. The red and green marks on the scrollbar disappear as you review each change.

You can undo or keep individual changes, or use **Undo All** and **Keep All** at the top of the file. The summary bar above the chat input expands upward and lets you review one file or all remaining changes at once.

At the end of a turn, the summary also shows eligible text files changed by local Codex shell commands such as Python and PowerShell scripts. The extension compares snapshots of the chat directory inside the trusted workspace. It uses Git for clean files and keeps pre-existing edits in memory. Small folders without Git use an in-memory snapshot.

Tracking uses command times and file events, so another process writing during a command can be included. Check the diff before undoing changes. Native patches take priority for the same path. Files edited in VS Code, overlapping agent commands, changes outside the chat directory and some ignored paths are skipped. Each snapshot covers up to 400 candidate files and 8 MB of UTF-8 text, with a 1 MB limit per file.

![Expand the file summary, keep one change, undo another, then keep all remaining changes](docs/inline-diff.gif)

### Quick file and code references

Drag files, folders, or code into the Codex input. Click **×** to remove a reference. You can also add references with the new commands in the context menu.

- **Add File to Codex Chat**
- **Add Folder to Codex Chat**
- **Add Selection to Codex Chat**

![Drag in extension.js and package.json, remove package.json, then add it back from the context menu](docs/drag-files.gif)

![Add lines 2–5 of extension.js from the context menu, then drag lines 8–10 into the same input](docs/add-selection.gif)

### Sidebar layout improvements

Each open chat has a tab at the top of the Codex sidebar. Chat history has moved from a dropdown menu to a collapsible panel on the right.

**Archive** and **Delete** appear side by side on the right of each chat entry. Both require confirmation. You can delete a chat without archiving it first.

The ring around the model name shows your remaining quota. Its tooltip shows the exact percentages and reset times.

![Chat tabs, the history panel with Archive and Delete, and the quota ring around the model name](docs/sidebar-layout.gif)

### Fork, model details, and message timestamps

**Fork** replaces the **…** button next to each reply so you can create a branch directly and skip that stupid submenu.

Between **Fork** and the timestamp, each reply shows the model and reasoning effort it used, such as `6.3 Astra High`. Hover over a timestamp to see the exact date and time.

![Hovering over the Fork button, then over a message timestamp to see the exact time](docs/fork-time.gif)

## Installation, activation, and removal

1. Install the Codex extension in VS Code.
2. Download the `.vsix` from the [latest release](https://github.com/Euralynx/codex-ide/releases/latest). Press `Ctrl + Shift + P`, run `Extensions: Install from VSIX…`, and select the file.
3. Search for **Codex IDE** in the **Extensions** panel to enable or disable it.

If you don’t feel like lifting a finger, just send your AI assistant the link to this repository and ask it to install the extension for you.

---

## 功能

Version 0.5.8

### 行内 Diff 审阅

Codex 的改动直接显示在源文件中，新增行标绿，删除行标红。删除行跟随编辑器的自动换行设置。滚动条上的红绿标记会在审阅后消失。

每个修改块可单独撤销或保留，文件顶部提供「全部撤销」和「全部保留」。紧贴输入框的汇总栏向上展开，可按文件或一次性保留、撤销所有待审阅的改动。

本地 Codex 通过 Python、PowerShell 等命令修改文本文件后，符合条件的改动会在本轮结束时加入汇总栏。插件对比受信任工作区内当前会话目录的前后快照。Git 仓库中，未改动文件的原文来自 Git，已有改动会在内存里保留。小型非 Git 目录直接使用内存快照。

插件根据命令时间和文件事件判断归属，其他进程在命令执行期间写入的内容也可能被收录，撤销前请核对差异。同一文件优先显示原生补丁。编辑器手动改动、会话目录外的文件、部分忽略路径和多个会话同时执行命令时归属不明的改动会跳过。每份快照最多处理 400 个候选文件和 8 MB 的 UTF-8 文本，单文件上限为 1 MB。

![展开文件汇总，保留一处修改，撤销另一处，再全部保留剩余改动](docs/inline-diff.gif)

### 快捷引用文件和代码

允许把文件/文件夹/代码拖进 Codex 输入框，点击 **×** 可以移除引用。也可以使用右键菜单的新增命令实现。
- 将文件添加到Codex Chat
- 将文件夹添加到Codex Chat
- 将所选内容添加到Codex Chat

![同时拖入 extension.js 和 package.json，移除 package.json 后再通过右键菜单加回来](docs/drag-files.gif)

![右键添加 extension.js 第 2–5 行，再将第 8–10 行拖进同一输入框](docs/add-selection.gif)

### 页面结构优化

Codex 侧栏顶部改为标签栏，每个打开的聊天占一个标签。聊天历史从下拉菜单改为可收起的右侧面板。

归档和删除按钮并排显示在每条聊天记录右侧，两项操作都需要二次确认。删除聊天无需先归档。

模型名周围的高亮线表示剩余额度，悬浮提示显示具体百分比和重置时间。

![聊天标签页、历史面板中的归档和删除按钮，以及模型名周围的剩余额度指示](docs/sidebar-layout.gif)

### Fork、模型信息和消息时间

将回复旁的 **...** 替换为 **Fork**，直接创建分支而不是原先愚蠢的二级菜单。

每条回复下方，**Fork** 和时间之间显示模型简称和推理等级，例如 `6.3 Astra High`。鼠标悬停在时间上可查看具体日期和时间。

![悬停查看 Fork 按钮和消息的具体时间](docs/fork-time.gif)

## 安装、启用与卸载

1. 在 VS Code 中安装Codex拓展。
2. 从[最新发布页](https://github.com/Euralynx/codex-ide/releases/latest)下载 `.vsix` 文件。按 `Ctrl + Shift + P`，运行 `Extensions: Install from VSIX…`，选择下载的文件。
3. 在 VS Code 的**扩展**面板中搜索 **Codex IDE**，即可启用或禁用。

如果你完全不想动，直接把本项目地址发给ai让它帮你安装即可。
