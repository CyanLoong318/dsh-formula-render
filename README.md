# dsh-formula-render

让 DeepSeek Harness 的聊天界面正常显示 LaTeX 数学公式和化学方程式。

English · [English README](README.en.md)

---

## 它解决什么问题

DSH 0.2.2-rc.5 的聊天渲染器有三个让人难受的地方：

1. **多行 `$$ … $$` 不渲染**，单行 `$…$` 虽然能渲染，但**流式输出期间不解析**，会先闪一段原文。
2. 内置 KaTeX **没有带 mhchem 扩展**，`\ce{CO2 + H2 <=> HCOOH}` 会显示成反斜杠原文。
3. 金额会被误伤：`$100 和 $200` 里的两个 `$` 被当成一对公式定界符，`$` 直接消失。

插件给了两种应对方式，默认是最稳的那种。

## 两种模式

在**左侧栏的「公式渲染」页**（∑ 图标）切换；同一份设置也出现在 **设置 → 插件 → 公式渲染** 的插件页上。主面板页还会显示当前状态（「彻底模式生效中」/「内置渲染器未改动」）和一段渲染预览。

| `mode` | 行为 | 风险 |
|---|---|---|
| `prompt`（默认） | 只加一段系统提示：让模型用 `\( … \)`、`\[ … \]` 或 ` ```math ` 写公式，化学式用普通 TeX，别用 `\ce{…}`。 | 无，不动任何内置 UI。 |
| `render` | 浏览器端接管内置的 `assistant-step` 消息渲染，在显示前改写文本（见下表）。旧消息、导入的历史记录一起生效。 | 引用了内置的 `@deepseek-ai/dsh-client-ui-primitives`，DSH 升级后可能需要跟着改。 |
| `both` | 两者都开。 | 同上。 |

两个配置字段都是 volatile，切换后立即生效，不用重启会话。

### 渲染模式具体做什么

| 输入 | 输出 | 说明 |
|---|---|---|
| `$E=mc^2$` | `\(E=mc^2\)` | 流式阶段也能显示 |
| `$$\na+b\n$$` | `\[\na+b\n\]` | 多行块 |
| 单个 `$5`、`$100 和 $200` | `\$5`、`\$100 和 \$200` | 转义，避免被内置解析器配对 |
| `\ce{CO2 + H2 <=> HCOOH}` | `\mathrm{CO}_{2} + \mathrm{H}_{2} \rightleftharpoons \mathrm{HCOOH}` | mhchem 转换 |
| `\ce{CaCO3 ->[高温] CaO + CO2 ^}` | `\mathrm{CaCO}_{3} \overset{\text{高温}}{\rightarrow} \mathrm{CaO} + \mathrm{CO}_{2} \uparrow` | 箭头条件、气体标记 |
| `\ce{CO3^{2-}}`、`\ce{Fe^3+}` | `\mathrm{CO}_{3}^{2-}`、`\mathrm{Fe}^{3+}` | 电荷 |
| `\ce{CuSO4*5H2O}` | `\mathrm{CuSO}_{4}\cdot5\mathrm{H}_{2}\mathrm{O}` | 结晶水 |
| `\ce{^{14}C}` | `^{14}\mathrm{C}` | 同位素 |
| `\ce{SO4^{2-}}` + ` ```math ` 围栏 | 同样转换 | 围栏里的也处理 |

代码块、行内代码里的内容一律不动。

## 安装（四种方式，任选）

### 1. npm（最快）

在 **设置 → 插件 → 添加插件** 里填包名，或用命令行：

```
dsh plugin add dsh-formula-render
```

国内网络访问 registry.npmjs.org 慢的话，插件管理器会自动回退到 `registry.npmmirror.com` 镜像。

### 2. 直接从 GitHub 安装

DSH：**设置 → 插件 → 添加插件**，粘贴：

```
github:CyanLoong318/dsh-formula-render
```

等价写法：`git+https://github.com/CyanLoong318/dsh-formula-render.git`

### 3. 通过插件市场索引

把下面这个地址加为插件市场索引（DSH 的插件市场支持自定义索引时）：

```
https://raw.githubusercontent.com/CyanLoong318/dsh-formula-render/main/plugin-market.json
```

### 4. 本地目录

`git clone` 或下载 ZIP 解压后，在 **设置 → 插件 → 添加插件** 里选择该目录（`dsh-formula-render`）。

安装完成后，左侧栏会出现 ∑「公式渲染」入口。要求 DSH `0.2.2-rc.5`（`< 0.3.0`）、Node `^22.19 || >=24`。npm 发行版尚未发布。

## 卸载 / 关闭

在插件列表里停用即可：系统提示小节立即移除，渲染模式注册的渲染器同时撤销，恢复内置渲染。

## 已知限制

- 渲染模式会**替换**内置的助手消息渲染器，思考行（reasoning）的折叠预览用本插件自己的判定，`compact` 模式下的摘要显示可能与内置略有差异。
- 覆盖范围：助手消息正文、思考内容、` ```math ` 围栏。用户消息、工具调用卡片、普通代码块不在范围内。
- `\ce{…}` 的转换覆盖常见写法（下标、电荷、状态、结晶水、箭头、同位素、条件箭头）；mhchem 的冷门扩展写法可能还没覆盖。
- 渲染器带错误边界：万一渲染失败会退化为纯文本，不会让消息变空白，控制台会打印 `[math-render]` 前缀的错误。
- 引用内置的 Markdown 组件属于跨包依赖，DSH 升级后若该包导出变化，渲染模式可能失效——那时切回 `prompt` 模式即可正常工作。

## 开发

```
math-render/
├─ index.js        # Host 半：系统提示小节 + 配置 schema（volatile）
├─ client.js       # 浏览器半：文本改写、助手渲染器、侧栏面板、设置页
├─ cordis.patch.yml
├─ locale/         # 插件元数据（中/英）
├─ icon.svg
└─ test/           # node:test 单测（无需 DSH）
```

跑测试（Node ≥ 22）：

```
npm test
```

> 在 DSH 的沙箱里 `npm test`（即 `node --test`）会因为子进程管道被拒（EPERM）失败，可以直接 `node test/normalize.test.mjs`。

调试：浏览器控制台过滤 `[math-render]`。渲染器分四级降级注册（priority → children → 两者），失败时会打印每次被拒的选项。

## 兼容性

- 在 DSH `0.2.2-rc.5`（Windows Desktop profile）上开发与验证。
- 依赖 `@deepseek-ai/dsh-client-ui-primitives` 的 `MarkdownText`、`DisclosureRow`、`TextShimmer`、`IconThinkOutlineRegular`、`JsonBlock`、`FenceMathBlock` 导出。
- 使用的 DSH 扩展点：`ctx.systemPrompt.section()`、`conversation.chat.node`（assistant-step）、`conversation.chat.markdown.fence`、`sidebar.panellist`、`main`、`settings.bundle.config`、`ctx.configForms`。

## License

[MIT](LICENSE) © CyanLoong
