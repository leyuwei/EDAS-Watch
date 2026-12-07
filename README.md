# EDAS Watch

Windows 和 macOS 的 EDAS 论文状态监控工具。祝您论文全中 · Wish You Accept

<img width="1050" height="700" alt="ScreenShot_2026-12-03_114652_296@2x" src="https://github.com/user-attachments/assets/de9c3bee-887e-4fa7-b702-6a3b8f98c459" />

## 使用

应用启动后每 6 小时检查一次 GitHub Releases，发现新版时会提示，并在首页显示下载入口。

1. Windows 直接运行对应架构的便携 `.exe`。macOS 解压 ZIP，将 `EDAS Watch.app` 移到固定位置后打开。
2. 首次启动时，在设置里填写并保存 EDAS 邮箱与密码，然后在首页点击 **EDAS 登录**。若 EDAS 要求人机验证，在打开的窗口中完成验证并点击 **Log on**。验证卡住或失败时可点击 **强制刷新**，重新加载登录页。
3. 点击论文旁的雷达按钮开启或停止监控。受监控的论文以淡黄色标记，第一次开启时会提示在哪里修改间隔。设置中的监控间隔适用于所有已选论文，默认 15 分钟。**刷新列表**会立即检查全部论文，论文行内的 **刷新** 只更新这一篇，**EDAS** 会在默认浏览器打开论文页面，**复制标题** 会将论文名放入剪贴板。
4. 窗口打开后，可从 Windows 任务栏或 macOS Dock 切回。关闭主窗口后程序继续在 Windows 托盘或 macOS 菜单栏运行。完全退出请使用托盘菜单里的 **退出 EDAS Watch**。需要开机自启动时，在应用设置中启用 **登录系统时自动启动**。搬动程序后，重新关闭并开启这项设置以更新路径。
5. 顶部 **EN / 中文** 按钮切换语言。设置中的 **模拟接收** 和 **模拟拒稿** 使用示例论文显示正式的系统弹窗样式，论文记录不受影响。

首次读取某篇受监控论文时建立状态基线。之后的明确状态变化或会话失效会触发系统提示，同时托盘图标会短暂闪烁。Windows 便携版使用系统对话框，macOS 使用系统通知，系统报告发送失败时改用对话框。

首次成功读取完整列表后，程序会记住当前账号的论文。后续检查发现新增论文时会立即通知。设置中的 **接收或拒稿时循环播放音乐** 默认关闭。开启以后，可在首页或托盘菜单点击 **停止音乐**。

首页的 **运行日志** 保留最近 200 条本机记录，包括查询时间、结果和出错原因。程序运行时每小时发一次运行提醒，区分监控继续、等待登录和未选论文等情况。Windows 的每小时提醒使用托盘气泡。

EDAS 会话和设置保存在本机的应用数据目录（macOS 为 `~/Library/Application Support/EDAS Watch`，Windows 为 `%APPDATA%\EDAS Watch`）。保存的密码与会话快照使用操作系统提供的加密保护。更换 EDAS 邮箱会清除前一账号的会话和监控项。macOS 构建使用临时签名，尚未经过 Apple 公证。Windows 构建尚未签名。

## 判定依据

- 论文列表的 **Status** 显示 Accepted 或背景为绿色时标记为 **已接收**。包含 Reject 时标记为 **已拒稿**。
- 列表未给出明确结果时，作者管理或撤稿操作仍可见就标记为 **等待结果**。
- 两列可识别且操作符都已消失时，查询论文详情。出现拒稿状态或提示时标记为 **已拒稿**，显示 Conference Keywords 时标记为 **已接收**。详情缺少明确信号时显示 **待确认**，保留通知使用的前一次明确状态。

## 开发

应用由 Electron 和原生 HTML、CSS、JavaScript 实现。构建需要 Node.js 22 或更新版本。

```sh
npm ci
npm start
npm test
npm run test:desktop
npm run dist:mac
npm run dist:win
```

macOS Universal 版应在 macOS 上构建。Windows 打包可在 Windows 上运行，也可以用支持 NSIS 的 Electron Builder 环境交叉构建。桌面集成测试使用本地模拟 EDAS 响应。运行 `npm exec -- electron tests/live.js` 可以使用临时应用配置手动验证真实 EDAS 登录和刷新。

GitHub Actions 的 **Windows portable build** 可以在 Windows 上运行桌面集成测试、构建双架构包，并启动 x64 便携包检查首页文字和设置按钮。
