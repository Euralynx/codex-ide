# Codex IDE

F**k Agent Window。
我不明白为什么所有的Agent都喜欢愚蠢的Agent window式的许愿机。本项目旨在优化 VS Code 中的 Codex 扩展，让其辅助你创作而非愚蠢的许愿。

[English](#features) · [简体中文](#功能) · [Releases](https://github.com/Euralynx/codex-ide/releases/latest)

## Features

Version 0.3.2

### File and code references

Drag files or folders from Explorer into the Codex input. Click **×** to remove a reference. To add a file back, right-click it in Explorer and choose **Add File to Codex Chat**.

![Drag in extension.js and package.json, remove package.json, then add it back from the context menu](docs/drag-files.gif)

Right-click selected code or drag it into the input. Both methods insert a reference with the file name and line range. The context menu shows the command for your selection.

- **Add File to Codex Chat**
- **Add Folder to Codex Chat**
- **Add Selection to Codex Chat**

![Add lines 2–5 of extension.js from the context menu, then drag lines 8–10 into the same input](docs/add-selection.gif)

### Fork and timestamps

Click **Fork** beside a reply to branch from that point. Hover over a timestamp like `9m ago` to see the exact date and time.

![Hovering over Fork and the relative timestamp on a Codex reply](docs/fork-time.gif)

### Quick delete

Hover over a local chat, click the **trash icon** to the left of Archive, then confirm deletion.

![The delete button appears beside Archive when you hover over a local chat](docs/quick-delete.gif)

## Installation, activation, and removal

1. Install the Codex extension in VS Code.
2. Download the `.vsix` file from the [latest release](https://github.com/Euralynx/codex-ide/releases/latest). Press `Ctrl + Shift + P`, run `Extensions: Install from VSIX…`, and select the downloaded file.
3. Open **Extensions** in VS Code and search for **Codex IDE** to enable or disable it.

If you’d rather skip the setup, just send your AI assistant the link to this repository and ask it to install the extension for you.

---

## 功能

Version：0.3.2

### 引用文件和代码

从资源管理器把文件或文件夹拖进 Codex 输入框，点击 **×** 可以单独移除引用。想加回来时，右键点击文件，选择「将文件添加到Codex Chat」。

![同时拖入 extension.js 和 package.json，移除 package.json 后再通过右键菜单加回来](docs/drag-files-zh.gif)

选中代码后，可以右键添加，也可以直接拖进输入框。两种方式都会插入带文件名和行号的引用。根据右键点击的对象，菜单会显示对应的命令。

- 将文件添加到Codex Chat
- 将文件夹添加到Codex Chat
- 将所选内容添加到Codex Chat

![右键添加 extension.js 第 2–5 行，再将第 8–10 行拖进同一输入框](docs/add-selection-zh.gif)

### Fork 和消息时间

点击回复旁的 **Fork**，从这条回复创建分支。消息时间显示为 `9m ago` 这样的简写，鼠标悬停时显示具体日期和时间。

![悬停查看 Fork 按钮和消息的具体时间](docs/fork-time.gif)

### 快捷删除

将鼠标移到本地对话上，点击归档按钮左侧的**垃圾桶**，确认后即可删除对话。

![悬停在本地对话上，显示归档按钮左侧的删除按钮](docs/quick-delete.gif)

## 安装、启用与卸载

1. 在 VS Code 中安装Codex拓展。
2. 从[最新发布页](https://github.com/Euralynx/codex-ide/releases/latest)下载 `.vsix` 文件。按 `Ctrl + Shift + P`，运行 `Extensions: Install from VSIX…`，选择下载的文件。
3. 在 VS Code 的**扩展**面板中搜索 **Codex IDE**，即可启用或禁用。

如果你完全不想动，直接把本项目地址发给ai让它帮你安装即可。
