# dsh-formula-render

Make LaTeX math and chemistry render properly in the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) chat UI.

[中文](README.md) · English

---

## The problem

DSH `0.2.2-rc.5` has three rough edges around math:

1. **Multi-line `$$ … $$` blocks do not render**, and single-line `$…$` — although supported when settled — is **not parsed while streaming**, so a formula flashes as raw text first.
2. The bundled KaTeX **has no mhchem extension**, so `\ce{CO2 + H2 <=> HCOOH}` shows as literal backslashes.
3. Money is mangled: the two `$` in `$100 and $200` are paired as one formula, and the delimiters disappear.

The plugin offers two ways to deal with this; the default is the safe one.

## Two modes

Switch on the **Math rendering** page in the left sidebar (∑ icon), or on the plugin's page under **Settings → Plugins**. The main page also shows the live status («thorough mode is on» / «built-in renderer untouched») and a preview.

| `mode` | Behaviour | Risk |
|---|---|---|
| `prompt` (default) | Adds one system-prompt section: the model writes math as `\( … \)`, `\[ … \]`, or a ` ```math ` fence, and writes chemistry as plain TeX instead of `\ce{…}`. | None; no built-in UI is touched. |
| `render` | Takes over the built-in `assistant-step` renderer and rewrites message text before display, including history and imported transcripts. | Imports the built-in `@deepseek-ai/dsh-client-ui-primitives`; a Harness upgrade may need a plugin update. |
| `both` | Both. | Same as above. |

Both config fields are volatile: switching applies immediately, without restarting the session.

### What render mode rewrites

| Input | Output |
|---|---|
| `$E=mc^2$` | `\(E=mc^2\)` (also while streaming) |
| `$$\na+b\n$$` | `\[\na+b\n\]` |
| `$5`, `$100 and $200` | `\$5`, `\$100 and \$200` (escaped, never paired) |
| `\ce{CO2 + H2 <=> HCOOH}` | `\mathrm{CO}_{2} + \mathrm{H}_{2} \rightleftharpoons \mathrm{HCOOH}` |
| `\ce{CaCO3 ->[高温] CaO + CO2 ^}` | `\mathrm{CaCO}_{3} \overset{\text{高温}}{\rightarrow} \mathrm{CaO} + \mathrm{CO}_{2} \uparrow` |
| `\ce{CO3^{2-}}`, `\ce{Fe^3+}` | charges as superscripts |
| `\ce{CuSO4*5H2O}` | hydrate dot |
| `\ce{^{14}C}` | isotope superscript |
| chemistry inside a ` ```math ` fence | converted too |

Code spans and code fences are never touched.

## Install (four options)

### 1. npm (fastest)

Pick the package by name in **Settings → Plugins → Add plugin**, or run:

```
dsh plugin add dsh-formula-render
```

On a slow network the plugin manager falls back to the `registry.npmmirror.com` mirror automatically.

### 2. Straight from GitHub

In DSH: **Settings → Plugins → Add plugin**, then paste:

```
github:CyanLoong318/dsh-formula-render
```

Equivalent: `git+https://github.com/CyanLoong318/dsh-formula-render.git`

### 3. Through a plugin-market index

Add this URL as a plugin-market index (when your DSH build accepts custom indexes):

```
https://raw.githubusercontent.com/CyanLoong318/dsh-formula-render/main/plugin-market.json
```

### 4. Local directory

`git clone` or unzip the archive, then pick the `dsh-formula-render` directory in **Settings → Plugins → Add plugin**.

After installation a ∑ "Math rendering" entry appears in the left sidebar. Requires DSH `0.2.2-rc.5` (`< 0.3.0`) and Node `^22.19 || >=24`. No npm release yet.

## Disable

Turn the plugin off in the plugin list: the prompt section disappears and the renderer registration is withdrawn immediately, restoring the built-in rendering.

## Limitations

- Render mode **replaces** the built-in assistant message renderer; the reasoning-row folded preview uses the plugin's own rule, so `compact` mode summaries can differ slightly from the built-in.
- Scope: assistant message bodies, reasoning text, and ` ```math ` fences. User messages, tool-call cards, and ordinary code blocks are out of scope.
- The `\ce{…}` conversion covers common mhchem syntax (subscripts, charges, states, hydrates, arrows, isotopes, conditioned arrows); rarer mhchem extensions may not be covered.
- The renderer has an error boundary: a failure degrades to plain text instead of blanking the message, and logs a `[math-render]` error.
- The cross-package import of built-in Markdown components may break on a Harness upgrade — switching back to `prompt` mode keeps working.

## Development

```
math-render/
├─ index.js        # Host half: prompt section + volatile config schema
├─ client.js       # Browser half: rewriting, assistant renderer, sidebar page, settings
├─ cordis.patch.yml
├─ locale/         # plugin metadata (en/zh)
├─ icon.svg
└─ test/           # node:test unit tests (no DSH needed)
```

```
npm test
```

> Inside the DSH sandbox `node --test test/` fails with EPERM (child-process pipes are blocked); run `node test/normalize.test.mjs` instead.

Debugging: filter the browser console by `[math-render]`. The renderer registers in four fallback steps (priority → children → both → bare) and logs every rejected option.

## Compatibility

- Developed and verified on DSH `0.2.2-rc.5` (Windows Desktop profile).
- Depends on these exports of `@deepseek-ai/dsh-client-ui-primitives`: `MarkdownText`, `DisclosureRow`, `TextShimmer`, `IconThinkOutlineRegular`, `JsonBlock`, `FenceMathBlock`.
- DSH extension points used: `ctx.systemPrompt.section()`, `conversation.chat.node` (`assistant-step`), `conversation.chat.markdown.fence`, `sidebar.panellist`, `main`, `plugins.bundle.config`, `ctx.configForms`.

## License

[MIT](LICENSE) © CyanLoong
