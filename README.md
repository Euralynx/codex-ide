# Codex IDE

F**k Agent Window。我不明白为什么所有的AI都喜欢愚蠢的Agent window式的许愿机。本项目旨在优化 VS Code 中的 Codex 扩展，让其辅助你创作而非愚蠢的许愿。

## Features

Version 0.3.1

- **Drag and drop** one or more files or folders, or a multiline text selection, directly into the Codex input box. References appear at the cursor. You can also right-click and choose one of these commands.
    - Add File to Codex Chat
    - Add Folder to Codex Chat
    - Add Selection to Codex Chat
- **Fork** replaces the “…” button. One click forks the conversation without opening a menu that only had one item.
- Message timestamps show how long ago each message was sent. Hover over a timestamp to see the exact date and time.
- In the local conversation list, click the **trash icon** to the left of the archive button to delete a conversation without archiving it first.

## Installation, activation, and removal

1. Install the Codex extension in VS Code.
2. Download the `.vsix` file from the [latest release](https://github.com/Euralynx/codex-ide/releases/latest). Press `Ctrl + Shift + P`, run `Extensions: Install from VSIX…`, and select the downloaded file.
3. Open **Extensions** in VS Code and search for **CodexIDE4VSCode** to enable or disable it.

If you’d rather skip the setup, just send your AI assistant the link to this repository and ask it to install the extension for you.

---

## 功能

Version：0.3.1

- 快捷拖动：允许将一个或多个文件/文件夹、多行文本**直接拖进 Codex 输入框**，并将引用插在光标处。右键菜单也添加对应命令以此实现上述效果：
    - “将文件添加到Codex Chat”
    - “将文件夹添加到Codex Chat”
    - “将所选内容添加到Codex Chat”
- 用 **Fork** 按钮替换了原来的「…」，现在你不用点开只有一个子内容的二级菜单。
- 消息时间显示为距离现在多久。鼠标悬停显示具体日期时间。
- 在本地对话列表里，点归档按钮左边的**垃圾桶**直接删除对话，而不是需要先归档再删除。

## 安装、启用与卸载

1. 在 VS Code 中安装Codex拓展。
2. 从[最新发布页](https://github.com/Euralynx/codex-ide/releases/latest)下载 `.vsix` 文件。按 `Ctrl + Shift + P`，运行 `Extensions: Install from VSIX…`，选择下载的文件。
3. 安装后，在 VS Code 的**拓展**中搜索**CodexIDE4VSCode**自行启用或禁用。

如果你完全不想动，直接把本项目地址发给ai让它帮你安装即可。
