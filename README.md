# Codex IDE

F**k Agent Window.

我不明白为什么所有的Agent都喜欢愚蠢的Agent Window式的许愿机。本项目旨在优化 VS Code 中的 Codex 扩展，让其辅助你创作而非愚蠢的许愿。

[English](#features) · [简体中文](#功能) · [Releases](https://github.com/Euralynx/codex-ide/releases/latest)

## Features

Version 0.5.4

### Inline diff review

Codex changes appear directly in the source file. Green marks additions and red marks deletions. Long deleted lines wrap to fit the editor. The red and green marks on the scrollbar disappear as you review each change.

You can undo or keep individual changes, or use **Undo All** and **Keep All** at the top of the file. The summary bar above the chat input expands upward and lets you review one file or all remaining changes at once.

![Expand the file summary, keep one change, undo another, then keep all remaining changes](docs/inline-diff.gif)

### Quick file and code references

Drag files, folders, or code into the Codex input. Click **×** to remove a reference. You can also add references with the new commands in the context menu.

- **Add File to Codex Chat**
- **Add Folder to Codex Chat**
- **Add Selection to Codex Chat**

![Drag in extension.js and package.json, remove package.json, then add it back from the context menu](docs/drag-files.gif)

![Add lines 2–5 of extension.js from the context menu, then drag lines 8–10 into the same input](docs/add-selection.gif)

### Sidebar layout improvements

The Codex sidebar now has a tab bar at the top, with one tab for each open chat. Chat history has moved from a dropdown menu to a collapsible panel on the right.

![Open the chat history panel and start a chat in a new tab](docs/chat-history.gif)

The new **Delete** button lets you delete a chat without archiving it first.
**Archive** and **Delete** appear side by side on the right of each chat entry. Both actions require confirmation.

![Archive and Delete buttons on the right of a local chat entry](docs/quick-delete.gif)

### Remaining quota indicator

A bright line around the model name shows your remaining quota. Hover over the name to see the exact percentage and reset time.

![Hover to see the remaining 5-hour and weekly quotas and their reset times. Switching from High to Ultra turns the blue sparks purple.](docs/usage.gif)

### Fork and message timestamps

**Fork** replaces the **…** button next to each reply so you can create a branch directly and skip that stupid submenu. Hover over a timestamp to see the exact date and time.

![Hovering over the Fork button, then over a message timestamp to see the exact time](docs/fork-time.gif)

## Installation, activation, and removal

1. Install the Codex extension in VS Code.
2. Download the `.vsix` from the [latest release](https://github.com/Euralynx/codex-ide/releases/latest). Press `Ctrl + Shift + P`, run `Extensions: Install from VSIX…`, and select the file.
3. Search for **Codex IDE** in the **Extensions** panel to enable or disable it.

If you don’t feel like lifting a finger, just send your AI assistant the link to this repository and ask it to install the extension for you.

---

## 功能

Version：0.5.4

### 行内 Diff 审阅

Codex 的改动直接显示在源文件中，新增行标绿，删除行标红。删除的长行会随编辑器宽度自动换行。滚动条上的红绿标记会在审阅后消失。

每个修改块可单独撤销或保留，文件顶部提供「全部撤销」和「全部保留」。紧贴输入框的汇总栏向上展开，可按文件或一次性保留、撤销所有待审阅的改动。

![展开文件汇总，保留一处修改，撤销另一处，再全部保留剩余改动](docs/inline-diff-zh.gif)

### 快捷引用文件和代码

允许把文件/文件夹/代码拖进 Codex 输入框，点击 **×** 可以移除引用。也可以使用右键菜单的新增命令实现。
- 将文件添加到Codex Chat
- 将文件夹添加到Codex Chat
- 将所选内容添加到Codex Chat

![同时拖入 extension.js 和 package.json，移除 package.json 后再通过右键菜单加回来](docs/drag-files-zh.gif)

![右键添加 extension.js 第 2–5 行，再将第 8–10 行拖进同一输入框](docs/add-selection-zh.gif)

### 页面结构优化

Codex 侧栏顶部改为标签栏，每个打开的聊天占一个标签。聊天历史从下拉菜单改为可收起的右侧面板。

![打开聊天历史侧栏，在新标签页中开始聊天](docs/chat-history.gif)

添加删除按钮以直接删除会话而不需要先归档。
归档和删除按钮并排显示在聊天条目的右侧，点击后需要二次确认。

![本地聊天条目右侧的归档和删除按钮](docs/quick-delete.gif)

### 剩余额度指示

为模型名周围添加高亮线以表示剩余额度。鼠标悬停显示具体百分比和重置时间。

![悬停查看 5 小时和每周剩余额度及重置时间，从 High 切到 Ultra 后，蓝色火星变为紫色](docs/usage.gif)

### Fork 和消息时间

将回复旁的 **...**替换为**Fork**，直接创建分支而不是原先愚蠢的二级菜单。鼠标悬停时显示具体日期和时间。

![悬停查看 Fork 按钮和消息的具体时间](docs/fork-time.gif)

## 安装、启用与卸载

1. 在 VS Code 中安装Codex拓展。
2. 从[最新发布页](https://github.com/Euralynx/codex-ide/releases/latest)下载 `.vsix` 文件。按 `Ctrl + Shift + P`，运行 `Extensions: Install from VSIX…`，选择下载的文件。
3. 在 VS Code 的**扩展**面板中搜索 **Codex IDE**，即可启用或禁用。

如果你完全不想动，直接把本项目地址发给ai让它帮你安装即可。
