# 打包与构建

本项目用 **Bun** 打包（无需 Vite/Webpack），入口在 `build.js`。

## 前置

- Bun 1.3 或更新版本（`bun --version`）
- 无需全局安装其它工具

## 构建步骤

```sh
bun install        # 安装依赖（Vue、happy-dom 等）
bun run build      # 构建到 dist/
```

构建产物在 `dist/`：

| 文件 | 说明 |
|---|---|
| `manifest.json` | 从仓库根目录拷贝 |
| `popup.html` | 弹窗入口，已注入打包后的 JS/CSS 引用 |
| `chunk-*.js` | 弹窗代码 + Vue 运行时（带 hash，自动引用） |
| `chunk-*.css` | 弹窗样式（tailwind.min.css） |
| `background.js` | Service Worker（IIFE 单文件，无外部依赖） |
| `icons/` | 扩展图标 |

`build.js` 每次会先清空 `dist/` 再生成，`dist/` 已加入 `.gitignore`。

## 在 Chrome 中加载（开发调试）

1. 打开 `chrome://extensions/`
2. 打开右上角「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择项目里的 **`dist`** 目录（不是仓库根目录）
5. 修改 `src/` 后重新执行 `bun run build`，再在扩展列表点刷新按钮

## 发布用压缩包

1. 确认 `manifest.json` 的 `version` 已更新
2. 执行 `bun run build`
3. 把 `dist/` 的**内容**打成 zip（注意不是把 dist 文件夹本身打进去）：

Windows（PowerShell）：

```powershell
bun run build
Compress-Archive -Path dist/* -DestinationPath aria2-fusion-1.0.0.zip -Force
```

macOS / Linux / Git Bash：

```sh
bun run build
cd dist && zip -r ../aria2-fusion-1.0.0.zip . && cd ..
```

生成的 zip 可用于 Chrome Web Store 上传，或解压后本地加载。

## 测试

```sh
bun test
```

- `tests/architecture.test.js`：共享模块的逻辑回归测试（`bun:test`）
- `tests/popup.test.js`：用 happy-dom 挂载整个弹窗，校验任务列表、速度图、弹窗、设置页

## 目录说明

```
src/
  background.js   Service Worker
  shared/         后台与弹窗共享的纯逻辑模块（ESM）
  popup/          Vue 3 弹窗（组件为 .js + template 字符串，无 .vue 插件）
build.js          Bun.build 构建脚本
manifest.json     扩展清单（源文件，构建时拷入 dist）
icons/            扩展图标
```

## 常见问题

- **加载根目录后报找不到 popup.html**：需要加载 `dist/`，先执行 `bun run build`。
- **改了代码没生效**：扩展加载的是 `dist/` 里的打包产物，改 `src/` 后必须重新 `bun run build` 并在 `chrome://extensions/` 点刷新。
- **想清理构建产物**：直接删 `dist/` 或重跑 `bun run build`（脚本会先清空）。
- **MV3 的 CSP 禁止 eval**：Vue 的 `template:` 字符串由 `vue-template-plugin.js` 在**构建期**编译成 `render` 函数（`bun run build` 与 `bun test` 都通过该插件加载），运行时只打包 `vue` 的 runtime-only 构建。不要换回 `vue/dist/vue.esm-bundler.js`（含运行时编译器，会被 CSP 拦截）。
