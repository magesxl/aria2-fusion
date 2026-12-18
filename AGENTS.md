# AGENTS.md

> **AI 编码准则**：本项目是 Chrome MV3 扩展（Bun 构建 + Vue 3 弹窗）。在生成、重构或修复代码时，**必须**遵守以下规范。

---

## 0. 通用编码原则

- **禁止在代码中添加注释**：代码本身应自解释，靠命名与结构表达意图，不写解释性注释。
- **命名明确用途**：变量、函数、模块命名必须直接表明其用途，做到见名知义。
- **ASD-STE100 标准**：对 AI 的指令与 AI 的回复均采用 ASD-STE100 简化技术英语标准（简单短句、受控词汇、单义表述）。

---

## 1. 项目概览

| 属性 | 值 |
| ---- | -- |
| 项目名称 | aria2-fusion（Aria2 下载管理器浏览器扩展） |
| 扩展形态 | Chrome Manifest V3（`manifest.json`，`background.service_worker` = `dist/background.js`） |
| 语言 | 原生 JavaScript（ESM），**无 TypeScript**（可选 JSDoc 供 IDE 检查） |
| 前端 | Vue 3（单文件模板字符串 + 构建期编译，见 `vue-template-plugin.js`） |
| 构建 | Bun（`bun run build` → `dist/`；`bun test`） |
| 测试 | `bun:test` + happy-dom（弹窗） |
| 样式 | 本地 `src/popup/tailwind.min.css`（无 CDN，MV3 CSP 限制） |

---

## 2. 目录结构

```text
build.js                    # Bun 构建脚本：打包弹窗与 Service Worker 到 dist/
vue-template-plugin.js      # 构建期把 Vue 模板字符串编译为 render 函数（CSP 禁 eval）
manifest.json               # 扩展清单，构建时拷入 dist/
src/
├── background.js           # Service Worker 入口：用真实 chrome adapter 装配后台
├── background-app.js       # 后台 module：createBackground({ chrome, connect })，集中事件接线与消息路由
├── shared/                 # 后台与弹窗共用的纯逻辑 module
│   ├── aria2.js            # 配置读写、RPC 请求、连接比较、地址校验
│   ├── aria2-tasks.js      # aria2 任务 RPC 封装（add/pause/resume/remove/retry/clear/...）
│   ├── config-sync.js      # 配置 latest-wins 读取
│   ├── connection-poller.js # 按连接合并轮询、丢弃旧结果
│   ├── takeover.js         # 接管判定与请求上下文缓存
│   ├── download-source.js  # 链接探测、文件名、Cookie、Range 支持、aria2 参数
│   ├── download-submission.js # 探测→Cookie→参数→提交（内部构造 aria2 tasks）
│   ├── download-handoff.js # Chrome 下载接管到 aria2，并发事件与失败回滚
│   ├── download-rules.js   # 响应分类、站点/扩展名规则
│   ├── download-list.js    # 任务快照轮询调度
│   ├── download-view.js    # 任务显示格式与 sparkline 几何
│   ├── badge-updates.js    # 徽章计数与 WebSocket/轮询同步
│   ├── pending-count.js    # 未完成任务数定义
│   ├── local-folder.js     # 本机 aria2 file:// 目录地址
│   └── task-commands.js    # 弹窗↔后台任务命令协议与处理
└── popup/                  # Vue 3 弹窗
    ├── main.js             # 挂载入口
    ├── App.js              # 顶层模板，编排交给 popup-controller
    ├── popup-controller.js # 弹窗状态与编排（依赖可注入，直接单测）
    ├── AddTaskModal.js / SettingsPanel.js / TaskRow.js / Sparkline.js
    └── popup.html
tests/
├── architecture.test.js    # shared module 回归测试
├── background.test.js      # 后台 module（fake chrome）测试
├── popup.test.js           # 弹窗挂载与 controller（happy-dom）
└── preload.js              # 注册 Vue 模板插件
docs/BUILD.md               # 打包与加载说明
```

**依赖方向**：`src/popup/* → src/shared/*`，`src/background-app.js → src/shared/*`，`src/background.js → background-app.js`。`shared/` 不得反向依赖 `popup/` 或 `background-app.js`。

---

## 3. 架构约定（重要）

- **module 用 `createXxx(deps)` 工厂**：依赖（`chrome`、`fetch`、`cookies`、`connect`、`inspect`、`tasksFor` 等）从参数注入，返回小 interface；测试跨 interface 驱动，不 mock 内部实现。
- **后台**：`createBackground({ chrome, connect })` 返回 `{ install }`；所有 `chrome.*` 监听、通知、徽章、闹钟、消息路由都在这里接线。`src/background.js` 只保留 `createBackground({ chrome }).install()`。
- **配置读取**：`readAria2Config(storage)` 可注入 storage adapter（默认 `chrome.storage.sync`）；并发读取走 `createConfigSync` 的 `sync()`（只有最后一次生效，过期/失败返回 `undefined`）。
- **接管判定**：规则（enabled、站点、GET/HEAD、大小、TTL、淘汰）只在 `takeover.js` 定义；调用方用 `observeRequest/observeResponse/contextFor/isEligible`。
- **下载提交**：`createDownloadSubmission({ cookies, inspect, tasksFor })` 的 `submit/add/verifyPending/discard` 接收 `config`，调用方不要再手造 `createAria2Tasks(config)` 传进去。
- **弹窗**：Vue 组件只放模板与展示逻辑；状态编排在 `popup-controller.js`，测试注入 `readConfig/sendMessage/watchStorage/createList`。
- **共享常量/协议**：消息 action、状态标签、默认配置等放在 `shared/`，不要在多处复制字面量。

---

## 4. 编码约定

- 纯 ESM；`src/` 内只用浏览器/Service Worker 可用的 API（`src/` 不得 `import 'node:*'`，构建脚本与测试除外）。
- 用户可见文案用中文；错误信息用 `throw new Error('中文提示')`。
- 事件监听与异步回调：明确 `void` 忽略的 Promise，或用 `.catch()` 保留回退路径。
- MV3 Service Worker 限制：不能用 `eval`/`new Function`；Vue 模板必须走 `vue-template-plugin.js` 编译；样式用本地 CSS。
- 不新增运行时依赖；需要类型提示时加 JSDoc（如 `download-source.js`），不必全量补。
- README 的目录结构与模块列表要随代码同步更新。

---

## 5. 测试约定

- 新增/修改非平凡逻辑（分支、循环、解析、状态机、取舍判定）必须配一条测试。
- 测试文件放 `tests/`，命名 `*.test.js`；共享逻辑进 `architecture.test.js`，后台接线进 `background.test.js`，弹窗进 `popup.test.js`。
- 不打真实网络：stub `globalThis.fetch`（或注入 `fetch`/`inspect`）并在用例结束恢复。
- 后台测试用 fake chrome（事件对象暴露 `addListener`/`listeners`/`fire`），不要设置全局 `chrome`。
- 断言用 `node:assert/strict`；异步等待用 `setTimeout`/`setImmediate` flush。

---

## 6. 快速参考：新增一个功能

1. 纯逻辑 → `src/shared/<module>.js` 导出 `pure function` 或 `createXxx(deps)` 工厂
2. 需要 chrome 能力 → 在 `createBackground` 内注入 adapter 并接线（必要时扩展参数）
3. 弹窗状态 → `popup-controller.js`，组件只接事件与展示
4. 类型检查（可选）：
   ```bash
   tsc --noEmit --allowJs --checkJs --strict false --target es2022 --module esnext \
     --moduleResolution bundler --lib es2022,dom --skipLibCheck src/shared/*.js
   ```
5. 测试 → 对应 `tests/*.test.js` 补一条
6. 同步 `README.md` 目录结构

---

## 7. 代码评审 Checklist

- [ ] module 依赖通过参数注入，新增 chrome 能力收在 `background-app.js`
- [ ] 接管判定改动在 `takeover.js`，未在 handoff/request 两侧各写一份
- [ ] 提交任务走 `download-submission`，未在调用方手造 tasks 再传入
- [ ] 配置读取走 `readAria2Config` / `createConfigSync`，未新增裸 `chrome.storage` 读取
- [ ] `src/` 内无 `node:*`、无 `eval`/`new Function`、无 CDN 资源
- [ ] 新增用户提示为中文，异常未被静默吞掉
- [ ] 非平凡逻辑有测试，`bun test` 全绿
- [ ] `bun run build` 通过，`dist/` 由构建生成（不手改）
- [ ] `README.md` 结构已同步

---

## 8. 构建与测试指令

```sh
bun install        # 安装依赖
bun test           # 运行全部测试
bun run build      # 构建到 dist/（Chrome 加载 dist 目录）
```

- 清理构建产物：`rm -rf dist` 后再 `bun run build`（`build.js` 自身也会清空 `dist/`）。
- 详细打包/发布步骤见 `docs/BUILD.md`。
