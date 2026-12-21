# Codex IDE

A community extension for the Codex sidebar and chat editor in Cursor on Windows. One VSIX includes five changes. The UI patches are opt-in and version-specific.

[Download Codex IDE 2.0.0](https://github.com/Euralynx/codex-ide/raw/refs/heads/main/dist/codex-ide-2.0.0.vsix) · [中文说明](#中文说明)

| Feature | Behavior |
| --- | --- |
| Explorer menu | Add selected local files to the current Codex chat. File menus omit the two “New Chat” actions after enabling the tweaks. Folder menus keep the new-chat option. |
| Drag and drop | Drop one or more files from Cursor Explorer onto the Codex composer to insert inline references at the caret. Existing draft text stays in place. No message is sent. |
| Fork | Click the branch icon under an eligible reply to fork from that turn. It replaces the overflow menu for that reply, including its extra details. The tooltip says **Fork**. There is no right-click menu on this button. |
| Timestamps | Message times update automatically. Examples include **Just now**, **9m ago**, **2h ago** and **3d ago**. Hover for the full local date and time in English. |
| Quick delete | Eligible local chat history rows show a trash button next to Archive. It opens the standard Codex delete confirmation. Running chats are excluded. |

## Compatibility

| Component | Supported build |
| --- | --- |
| OS | Windows x64, local workspace |
| Cursor | 3.28.7 |
| OpenAI Codex extension | `openai.chatgpt` 26.1215.41732, win32-x64 |

The patcher verifies the installed files against SHA-256 hashes. Other builds or edits may require a new patch set. Stock VS Code, remote sessions, and the standalone Codex app are outside the tested scope. This project is independent of OpenAI and Cursor.

## Installation

1. Install and enable Codex in Cursor. Download the VSIX linked above.
2. Run **Extensions: Install from VSIX…** from the command palette and select the file. The extension uses the ID `local-tools.codex-explorer-menu` to upgrade the earlier Explorer-only extension.
3. In a trusted local workspace, run **Codex IDE: Check compatibility**. A clean installation shows six original files.
4. Run **Codex IDE: Enable UI tweaks**. Review the file list and confirm. Fully quit and reopen Cursor.

Explorer commands are registered by the extension. Enabling the remaining changes writes to Cursor's workbench JavaScript, the corresponding checksum in `product.json`, and four Codex webview bundles. The VSIX contains patch fragments and a manifest. Original application bundles and chat data are excluded.

## Restore and update

**Run Codex IDE: Restore original files before uninstalling the extension or updating the editor or Codex.** Restart Cursor afterwards. Uninstalling the VSIX alone leaves the patched application files in place.

Originals are saved under the extension's global storage in `originals/`. Restore requires these exact backups. A pre-existing manual patch may be recognized as applied without a backup in this extension. Keep the backups from the original installation. If an update replaces a file with an unknown build, restore from a matching backup or reinstall the affected official package. Avoid copying an older bundle into a different release.

## Build and test

Python 3.10+ builds the VSIX using the standard library. Run the tests with Node.js 20+.

```sh
python tools/package.py
node test/smoke.js
```

Supply clean directories for the optional integration test. The script copies only the necessary files into a temporary directory, checks rejection of a modified file, applies the patch set twice, then restores the originals.

```sh
node test/smoke.js "<Cursor resources/app>" "<Codex extension directory>"
```

The UI tests use simulated actions and never delete a chat. Patch offsets refer to original file bytes, in descending order. Preserve line endings in `patches/` when editing or packaging.

## 中文说明

适用于 Windows x64 本地版 Cursor 3.28.7 和 Codex 26.1215.41732。五项功能打包在同一个 VSIX 中。

- 右键将选中的文件添加到当前对话，隐藏文件菜单中的两项新建对话操作。文件夹保留新建对话选项。
- 从 Cursor 文件树拖入多个文件，在 Codex 输入框插入行内引用，保留草稿，不自动发送。
- 每条可分支回复下方的三点菜单换成 **Fork** 按钮，左键直接分支。原菜单里的详情不再显示。
- 消息时间显示为 **9m ago**、**3d ago** 等，悬浮时显示完整英文日期和本地时间。
- 本地聊天历史增加删除按钮，仍需在 Codex 原生弹窗中确认。

下载页面顶部的 VSIX，在 Cursor 中按 **Ctrl + Shift + P**，选择 **Extensions: Install from VSIX…**。在可信的本地工作区运行 **Codex IDE: Check compatibility**，再运行 **Codex IDE: Enable UI tweaks**，确认后完全退出并重启 Cursor。

**更新或卸载前先运行 Codex IDE: Restore original files 并重启。** 补丁会修改 Cursor 和 Codex 安装目录，单独卸载 VSIX 不会撤销它。已经手动打过补丁的用户请保留旧备份。版本或文件校验不匹配时，扩展会停止写入。
