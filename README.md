# Aria2 Fusion

## 项目概述
Aria2 Fusion 是一款以浏览器扩展形式呈现的现代风格 Aria2 下载管理器，它为用户提供了便捷、高效的下载管理体验。通过简洁直观的界面，用户能够轻松管理 Aria2 下载任务，同时具备丰富的功能，如实时监控下载速度、添加和管理下载任务、设置下载参数等。

## 主要功能

### 1. 连接测试
- 支持连接测试功能，用户点击测试按钮即可检查与 Aria2 服务器的连接状态。
- 若连接成功，会显示 Aria2 的版本信息；若连接失败，会给出相应的错误提示。

### 2. 下载速度监控
- 利用图表实时展示下载速度的变化，用户可直观了解下载的实时状态。
- 速度图表采用蓝色主题，视觉效果清晰，支持鼠标悬停查看具体的下载速度。

### 3. 下载任务管理
- **添加任务**：点击添加任务按钮，打开模态框输入下载链接，还可设置下载优先级和连接数等高级选项。
- **暂停与继续**：可随时暂停或继续正在进行的下载任务。
- **删除任务**：支持删除下载中、等待中、已完成、暂停或出错的下载任务。
- **重试任务**：当下载任务出现错误时，可点击重试按钮重新开始下载。
- **打开文件夹**：本机 aria2 的已完成任务可在浏览器中打开下载目录，需要开启扩展的“允许访问文件网址”。连接远程 aria2 时，弹窗显示服务器上的目录路径。

### 4. 下载列表更新
- 智能更新下载列表，仅更新有变动的部分，提高性能和响应速度。
- 当下载任务的状态发生变化时，会高亮显示该任务，提醒用户注意。

### 5. 设置功能
- **保存设置**：用户可对下载参数等设置进行保存，以便下次使用。
- **重置设置**：支持将设置恢复到默认状态。
- **高级选项切换**：提供高级选项的切换功能，方便用户根据需求进行个性化设置。

### 6. 错误提示
- 当出现错误时，会在页面底部弹出错误提示框，显示错误信息，并在一定时间后自动消失。

## 项目结构
```plaintext
aria2-fusion/
├── build.js                  # Bun 构建脚本，把弹窗与 Service Worker 打包到 dist/。
├── vue-template-plugin.js    # 构建期把 Vue 模板字符串编译成 render 函数。
├── manifest.json             # Chrome 扩展清单，构建时拷入 dist/。
├── package.json              # 依赖与脚本（bun run build / bun test）。
├── icons/                    # 扩展图标。
├── svg/                      # 图标的 SVG 源文件。
├── docs/                     # 构建与打包说明。
├── tests/
│   ├── architecture.test.js  # 共享模块的逻辑回归测试。
│   ├── background.test.js    # 后台 module 的事件接线与消息路由（fake chrome）。
│   ├── popup.test.js         # 弹窗挂载与 controller 测试（happy-dom）。
│   └── preload.js            # 测试前注册 Vue 模板插件。
├── src/
│   ├── background.js         # Service Worker 入口：用真实 chrome adapter 装配后台。
│   ├── background-app.js     # 后台 module：chrome 作为 adapter 注入，事件接线与消息路由集中于此。
│   ├── shared/               # 后台与弹窗共用的纯逻辑模块。
│   │   ├── aria2.js              # 设置读写、RPC 请求、连接比较与地址校验。
│   │   ├── aria2-tasks.js        # 在指定连接上创建、暂停、删除、重试和批量清理任务。
│   │   ├── config-sync.js        # 配置读取的 latest-wins 同步，过期结果与失败不生效。
│   │   ├── download-source.js    # 探测下载地址、文件名、Cookie 与 HTTP Range 支持。
│   │   ├── download-submission.js # 下载入口共用流程：探测 → Cookie → 参数 → 提交任务，内部构造 aria2 tasks。
│   │   ├── download-handoff.js   # 将 Chrome 下载接管到 aria2，处理并发事件和失败补偿。
│   │   ├── takeover.js           # 接管判定与请求上下文缓存：规则、GET/HEAD 过滤、站点与大小判定集中在一处。
│   │   ├── local-folder.js       # 判断本机 aria2 并生成可打开的 file:// 目录地址。
│   │   ├── badge-updates.js      # 合并后台刷新与弹窗统计，更新工具栏徽章与观测时钟。
│   │   ├── connection-poller.js  # 按连接合并轮询请求，丢弃旧结果。
│   │   ├── download-list.js      # 读取任务快照，调度刷新并保留上次读取结果。
│   │   ├── download-view.js      # 任务显示格式化与 sparkline 几何。
│   │   ├── pending-count.js      # 未完成任务数的共用状态定义。
│   │   └── task-commands.js      # 弹窗与后台之间的任务命令协议与处理。
│   └── popup/                # Vue 3 弹窗。
│       ├── main.js               # 挂载入口。
│       ├── App.js                # 顶部栏与模板，编排交给 popup-controller。
│       ├── popup-controller.js   # 弹窗状态与编排（可注入依赖，直接单测）。
│       ├── AddTaskModal.js       # 添加任务弹窗。
│       ├── SettingsPanel.js      # 设置面板。
│       ├── TaskRow.js            # 单个任务行。
│       ├── Sparkline.js          # 下载速度心跳图。
│       ├── popup.html            # 弹窗 HTML。
│       └── tailwind.min.css      # 压缩后的 Tailwind CSS。
├── LICENSE
└── README.md
```

## 安装与使用
1. **安装**：将项目文件打包成浏览器扩展并加载到浏览器中。
2. **使用**：点击浏览器工具栏中的扩展图标，打开弹出窗口，即可开始使用各种功能。

## 注意事项
- 请确保 Aria2 服务器已正确配置并运行，以便扩展能够正常连接和管理下载任务。
- 在使用高级选项时，请根据自己的网络环境和需求进行合理设置，避免影响下载性能。

## aria2 问题
-  如果网站不支持Rang下载，aria2下载的文件会有问题，需要设置split参数为1
   部分网站Rang响应有问题 响应支持Rang下载 但实际不支持 会导致下载文件有问题
   --max-connection-per-server 用于设置从 单个服务器 下载时，aria2 可以建立的最大并发连接数
   默认情况下，aria2 的 --max-connection-per-server 值为 1，即每个服务器只使用一个连接。
-  扩展使用短 Range GET 跟随下载重定向，并从 `Content-Range` 读取文件总大小。首个请求确认文件可匿名下载后，如果后续分片验证失败，aria2 会使用单连接。
   max-connection-per-server：控制每个服务器的最大连接数。
   split：控制文件分块下载的最大数量。
   如果服务器不支持分片下载，必须将这两个参数设置为 1，否则会导致下载文件有问题 。 
-  自动接管探测带浏览器会话 Cookie；交给 aria2 时把该站点的 Cookie 放进 `header`。探测不可用或被登录页挡住时，按 Chrome 已知大小先交给 aria2 验证，失败则回滚并保留 Chrome 下载。
-  GitHub Release 的附件探测发生网络错误时，扩展会让 aria2 先尝试已签名的附件地址。确认总大小一致并收到数据后再取消 Chrome 下载。


## 自动接管规则

- 后台用 `webRequest`（非阻塞观察）在请求阶段读取响应信息，按 `Content-Disposition: attachment`、`Content-Type`（`application/*`、`video/*`、`audio/*` 等）和扩展名列表判断是否接管，并缓存请求的 Referer、User-Agent 与文件总大小。
- 判定还支持站点规则：设置里的「仅接管站点」「跳过站点」（每行一个域名，子域名一并匹配）与「接管扩展名」（逗号分隔）。
- 命中规则的下载直接复用缓存的文件名、大小与请求头（带 UA），跳过二次探测；服务端声明支持 Range 时仍会抽检分片。未命中（如 Service Worker 刚重启）时退回原有探测流程。
- POST 触发的下载无法交给 aria2，按原流程留给浏览器。

## 任务状态同步

- 弹窗显示任务列表时串行读取任务快照。操作在查询途中完成时，当前请求结束后立即补刷。切换连接会取消旧查询，断线时保留上次成功的列表。
- 后台处理任务操作，并核对弹窗发来的连接是否仍然有效。清空和重试分别报告每一步的结果，便于区分任务变更与记录清理失败。
- 徽章复用弹窗查询的全局统计。后台通过 WebSocket 和 Chrome 闹钟补刷，弹窗关闭后也能清除已完成任务留下的计数。

## 开发与构建

前端使用 Vue 3 + Bun 构建，源码在 `src/`（`src/popup/` 为弹窗，`src/background.js` 为 Service Worker，`src/shared/` 为共享模块）。

```sh
bun install        # 安装依赖
bun run build      # 构建到 dist/，在 Chrome 中加载 dist 目录
bun test           # 运行回归测试
```

打包、加载到 Chrome、发布 zip 的详细步骤见 [docs/BUILD.md](docs/BUILD.md)。
