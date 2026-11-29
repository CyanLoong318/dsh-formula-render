// dsh-formula-render — client half.
//
// Chat's Markdown renderer understands `\( … \)` and `\[ … \]` (and ```math
// fences), but shows `$…$` / `$$…$$` as literal text. In `render` mode this
// bundle re-registers the `assistant-step` Chat node renderer and normalizes
// those delimiters before the built-in Markdown component parses the text; the
// markup, labels, images, reasoning rows and file mentions stay the same.
window.__ModuleLoader__.load({
  id: 'dsh-formula-render',
  factory: (require) => {
    const React = require('react')
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    const { MarkdownText, JsonBlock, DisclosureRow, TextShimmer, IconThinkOutlineRegular, FenceMathBlock } = primitives
    const h = React.createElement
    const { memo, useCallback, useMemo } = React

    const ENTRY_ID = 'math-render'
    const STYLE_ID = 'dsh-formula-render-style'
    /** A keyed cell renders its lowest-priority occupant, so shadow with a negative rank. */
    const MODE_PRIORITY = -100
    const MODE_KEY = 'dsh-formula-render:mode'

    /** Remember the chosen mode locally so a page reload keeps the renderer. */
    function readStoredMode() {
      try {
        const value = window.localStorage.getItem(MODE_KEY)
        return value === 'prompt' || value === 'render' || value === 'both' ? value : undefined
      } catch {
        return undefined
      }
    }

    function storeMode(value) {
      try {
        window.localStorage.setItem(MODE_KEY, value)
      } catch {
        // Private or quota-limited storage keeps the in-memory value only.
      }
    }

    // ---------------------------------------------------------------- helpers

    /** Whether a path is absolute in either spelling the Host accepts. */
    function isAbsolutePath(path) {
      return path.startsWith('/') || /^[A-Za-z]:[/\\]/.test(path) || path.startsWith('\\\\')
    }

    /** Address an absolute file through the authenticated file route. */
    function fileMediaUrl(base, path) {
      if ((!/^https?:/u.test(base) && !base.startsWith('dsh-app://app/')) || !isAbsolutePath(path)
        || /^[/\\]{2}/u.test(path) || /[\u0000-\u001f\u007f]/u.test(path)) return undefined
      try {
        return new URL('api/file?path=' + encodeURIComponent(path), base).href
      } catch {
        return undefined
      }
    }

    /** Resolve an authored Markdown image destination for local paths. */
    function localPathMediaUrl(base, value) {
      let path
      try {
        path = decodeURIComponent(value.split(/[?#]/u)[0] || '')
      } catch {
        return undefined
      }
      return fileMediaUrl(base, path)
    }

    /** Join a workspace-relative path onto the Session directory. */
    function resolveWorkspacePath(cwd, path) {
      if (isAbsolutePath(path)) return path
      if (cwd === undefined || cwd === null || cwd === '') return path
      const separator = /^[A-Za-z]:[/\\]/.test(cwd) && cwd.includes('\\') ? '\\' : '/'
      const base = String(cwd).replace(/[/\\]+$/, '')
      const relative = path.replace(/^(?:\.?[/\\])+/, '')
      return base + separator + relative
    }

    /** Resolve a recorded path against the Session's live directory. */
    function sessionFilePath(ctx, sessionId) {
      return (path) => {
        try {
          const cwd = ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd
          const binding = ctx.sessions.binding(sessionId)
          const current = binding?.session.projections.faceOf('workingDirectory').getSnapshot()
          return resolveWorkspacePath(current ?? cwd, path)
        } catch {
          return path
        }
      }
    }

    // ------------------------------------------------------- math normalization

    const DOLLAR = '$'

    /** Heuristic: does the text between two dollar signs look like TeX rather than prose or money? */
    function looksLikeMath(inner) {
      if (inner.length > 600) return false
      if (/[\u3400-\u9fff\uf900-\ufaff]/.test(inner)) return false
      if (/\\[A-Za-z]+/.test(inner)) return true
      if (/[\\^_={}<>]/.test(inner)) return true
      if (/^[A-Za-z][A-Za-z0-9]*$/.test(inner)) return true
      if (/^[A-Za-z0-9]+$/.test(inner) && /[0-9]/.test(inner) && /[A-Za-z]/.test(inner)) return true
      if (/^[A-Za-z0-9()+\-*/=<>|,.'\s]+$/.test(inner) && /[+\-*/=<>^_]/.test(inner)) return true
      if (/^[A-Za-z0-9]+\([^)]*\)$/.test(inner)) return true
      return false
    }

    /**
     * Rewrite mhchem (`\ce{…}`) into plain KaTeX TeX: this build ships KaTeX
     * without the mhchem extension, so `\ce` would otherwise show as raw text.
     */
    function convertCe(body) {
      const commands = []
      const holdCommand = (tex) => {
        commands.push(tex)
        return '\u0002' + (commands.length - 1) + '\u0003'
      }
      let s = body.trim()
      // A bracketed condition sits above the arrow (`->[高温]`).
      s = s.replace(/(<=>>|<<=>|<=>|<->|->|<-|=>|<=)\[([^\]]*)\]/g, (match, arrow, condition) => holdCommand(
        '\\overset{\\text{' + condition.trim() + '}}{' + ({
          '<=>>': '\\rightleftharpoons',
          '<<=>': '\\rightleftharpoons',
          '<=>': '\\rightleftharpoons',
          '<->': '\\leftrightarrow',
          '->': '\\rightarrow',
          '<-': '\\leftarrow',
          '=>': '\\Rightarrow',
          '<=': '\\Leftarrow',
        }[arrow]) + '}',
      ))
      s = s.replace(/<=>>|<<=>|<=>|<->|->|<-|=>|<=/g, (match) => holdCommand({
        '<=>>': '\\rightleftharpoons',
        '<<=>': '\\rightleftharpoons',
        '<=>': '\\rightleftharpoons',
        '<->': '\\leftrightarrow',
        '->': '\\rightarrow',
        '<-': '\\leftarrow',
        '=>': '\\Rightarrow',
        '<=': '\\Leftarrow',
      }[match]))
      s = s.replace(/\*/g, () => holdCommand('\\cdot'))
      // Charges first, so their signs and digits never become subscripts.
      s = s.replace(/\^\{?([0-9]*[+-])\}?/g, (match, charge) => holdCommand('^{' + charge + '}'))
      // A lone `^` is mhchem's gas-escape marker; `^{14}C` keeps its superscript.
      s = s.replace(/\^(?!\{)/g, () => holdCommand('\\uparrow'))
      // Element counts and state parens: digits after a letter or bracket.
      s = s.replace(/([A-Za-z)\]])([0-9]+)/g, '$1_{$2}')
      // Chemistry is set upright.
      s = s.replace(/([A-Za-z]+)/g, '\\mathrm{$1}')
      s = s.replace(/\u0002(\d+)\u0003/g, (match, index) => commands[Number(index)])
      return s.trim()
    }

    /** Wrap converted chemistry in math when it sits in prose, or inline it when already in math. */
    function applyChemistry(text, forceMath = false) {
      if (text.indexOf('\\ce') === -1 && text.indexOf('\\pu') === -1) return text
      const insideMath = (source, index) => {
        if (forceMath) return true
        const before = source.slice(0, index)
        const open = Math.max(before.lastIndexOf('\\('), before.lastIndexOf('\\['))
        const close = Math.max(before.lastIndexOf('\\)'), before.lastIndexOf('\\]'))
        return open > close
      }
      let out = ''
      let cursor = 0
      for (;;) {
        const ceAt = text.indexOf('\\ce{', cursor)
        const puAt = text.indexOf('\\pu{', cursor)
        const at = ceAt === -1 ? puAt : (puAt === -1 || ceAt < puAt ? ceAt : puAt)
        if (at === -1) {
          out += text.slice(cursor)
          return out
        }
        out += text.slice(cursor, at)
        const isPu = at === puAt
        const bodyStart = at + 4
        // Walk to the matching brace so `\ce{CO3^{2-}}` keeps its charge braces.
        let depth = 1
        let index = bodyStart
        while (index < text.length && depth > 0) {
          const char = text[index]
          if (char === '{') depth += 1
          else if (char === '}') depth -= 1
          if (depth === 0) break
          index += 1
        }
        if (depth !== 0) {
          // Still streaming an unbalanced group: leave the source alone.
          out += text.slice(at)
          return out
        }
        const body = text.slice(bodyStart, index)
        const tex = isPu ? '\\mathrm{' + body.trim() + '}' : convertCe(body)
        out += insideMath(text, at) ? tex : '\\(' + tex + '\\)'
        cursor = index + 1
      }
    }

    /**
     * Rewrite `$…$`, `$$…$$` and multi-line `$$` blocks into the delimiters Chat
     * renders. Chat pairs single dollars itself, so every dollar we do not turn
     * into math is escaped: `$100 和 $200` must stay money, not become a pair.
     */
    function rewriteDollars(text) {
      const authored = []
      let s = text.replace(/\\\$/g, (match) => {
        authored.push(match)
        return '\u0004' + (authored.length - 1) + '\u0005'
      })
      const display = (lead, indent, body) => lead + indent + '\\[\n' + body + '\n' + indent + '\\]'
      s = s
        .replace(/(^|\n)([ \t]*)\$\$[ \t]*\n([\s\S]*?)\n[ \t]*\$\$[ \t]*(?=\n|$)/g, (match, lead, indent, body) => {
          const tex = body.trim()
          return tex === '' ? match : display(lead, indent, tex)
        })
        .replace(/\$\$([^\n$]+?)\$\$/g, (match, tex) => {
          const inner = tex.trim()
          return inner !== '' && looksLikeMath(inner) ? '\\(' + inner + '\\)' : match
        })
        .replace(/(?<![\\$])\$(?![\s$])([^\n$]{1,600}?)(?<![\s\\])\$(?!\d)/g, (match, tex) => {
          const inner = tex.trim()
          return inner !== '' && looksLikeMath(inner) ? '\\(' + inner + '\\)' : match
        })
        .replace(/\$/g, '\\$')
      return s.replace(/\u0004(\d+)\u0005/g, (match, index) => authored[Number(index)])
    }

    /** Normalize dollar math and mhchem outside code spans and fences; everything else is returned unchanged. */
    function normalizeMathText(input) {
      if (typeof input !== 'string') return input
      const hasDollar = input.indexOf(DOLLAR) !== -1
      const hasChemistry = input.indexOf('\\ce') !== -1 || input.indexOf('\\pu') !== -1
      if (!hasDollar && !hasChemistry) return input
      const held = []
      const hold = (chunk) => {
        held.push(chunk)
        return '\u0000' + (held.length - 1) + '\u0001'
      }
      let text = input
      text = text.replace(/(^|\n)([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?\n\2\3[ \t]*(?=\n|$)/g, (match) => hold(match))
      // An unterminated fence is still being streamed: its body is code, not prose.
      text = text.replace(/(^|\n)([ \t]*)(```|~~~)[\s\S]*$/, (match) => hold(match))
      text = text.replace(/`[^`\n]*`/g, (match) => hold(match))
      text = rewriteDollars(text)
      text = applyChemistry(text)
      return text.replace(/\u0000(\d+)\u0001/g, (_, index) => held[Number(index)])
    }

    // --------------------------------------------------------------- reasoning

    /** Prepare complete or streaming reasoning for display. */
    function reasoningText(text) {
      if (text[0] !== '<') return text
      const opening = '<signature>'
      if (opening.startsWith(text)) return ''
      if (!text.startsWith(opening)) return text
      const closing = '</signature>'
      const end = text.indexOf(closing, opening.length)
      if (end === -1) return ''
      let start = end + closing.length
      while (start < text.length) {
        if (text[start] === '\n') start++
        else if (text[start] === '\r' && text[start + 1] === '\n') start += 2
        else break
      }
      return text.slice(start)
    }

    function firstLine(text) {
      const newline = text.indexOf('\n')
      return newline === -1 ? text : text.slice(0, newline)
    }

    function latestCompletedParagraphFirstLine(text) {
      let summary = ''
      let paragraphStart = 0
      const separator = /\r?\n(?:[\t ]*\r?\n)+/g
      for (;;) {
        const nextParagraph = separator.exec(text)
        const paragraphEnd = nextParagraph === null ? text.length : nextParagraph.index + nextParagraph[0].indexOf('\n')
        const newline = text.indexOf('\n', paragraphStart)
        if (newline !== -1 && newline <= paragraphEnd) {
          const candidate = text.slice(paragraphStart, newline).trim()
          if (candidate !== '') summary = candidate
        }
        if (nextParagraph === null) return summary
        paragraphStart = nextParagraph.index + nextParagraph[0].length
      }
    }

    /** Localized Markdown chrome copy for the Chat namespace. */
    function markdownLabels(t) {
      return {
        code: {
          copyLabel: t('copy'),
          copiedLabel: t('copied'),
          toolbarLabels: { codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap') },
        },
        footnotes: t('markdown.footnotes'),
      }
    }

    const ReasoningRow = memo(function ReasoningRow({ text: rawText, running, textInteractionSource = false, useDisclosure, renderSlot, t }) {
      const { expanded, toggle } = useDisclosure()
      const prepared = useMemo(() => {
        const text = reasoningText(rawText)
        return { text, hidden: text !== rawText && text.trim() === '' }
      }, [rawText])
      const text = prepared.text
      const summaryText = running ? latestCompletedParagraphFirstLine(text) : firstLine(text)
      const summary = useMemo(() => summaryText.replaceAll('**', ''), [summaryText])
      const preview = !expanded && summary !== ''
      const collapsedContent = useMemo(() => h(React.Fragment, null,
        h('span', { className: 'mr-think-sep', 'data-shimmer-decoration': '' }),
        h('span', { className: 'mr-think-summary', 'data-streaming': running ? '' : undefined },
          h('span', { className: 'mr-think-summary-text' }, h(TextShimmer, null, summary))),
      ), [running, summary])
      const content = useMemo(() => (expanded
        ? h('div', {
          className: 'mr-think-body',
          'data-text-interaction-source': textInteractionSource && !running ? '' : undefined,
        }, renderSlot('conversation.chat.reasoning.body', { rawText, text: normalizeMathText(text), running }))
        : undefined), [expanded, renderSlot, running, rawText, text, textInteractionSource])
      if (prepared.hidden) return null
      return h('div', {
        className: 'mr-think',
        'data-variant': 'think',
        'data-state': running ? 'running' : 'ok',
        'data-expanded': expanded ? '' : undefined,
        'data-preview': preview ? '' : undefined,
      },
      running ? h('span', { className: 'mr-vh' }, t('row.running')) : null,
      h(DisclosureRow, {
        rowClassName: 'mr-think-row',
        leadingClassName: 'mr-think-leading',
        titleClassName: 'mr-think-title',
        icon: h(IconThinkOutlineRegular, { size: 14 }),
        title: t('message.think'),
        running,
        open: expanded,
        expandable: true,
        expandOnRowClick: true,
        onToggle: toggle,
        collapsedContent,
      }, content))
    })

    /** Render one ```math fence after converting mhchem, keeping Chat's settled-only rule. */
    function MathFenceLayer({ code, streaming, children }) {
      if (streaming) return children
      try {
        return h(FenceMathBlock, { code: applyChemistry(String(code), true) })
      } catch (error) {
        console.error('[math-render] math fence failed; leaving the code block', error)
        return children
      }
    }

    /** Keep a folded Turn's inline reasoning hidden, exactly like Chat's own renderer. */
    function ProcessReasoning({ hidden, reveal, useGroupAction, children }) {
      const ref = typeof useGroupAction === 'function' ? useGroupAction(hidden, reveal) : undefined
      return h('div', { ref, 'data-turn-process-inline': hidden ? '' : undefined }, children)
    }

    // ------------------------------------------------------------- assistant

    const AssistantStepView = memo(function AssistantStepView(props) {
      const node = props.node
      const data = (node && node.data) || {}
      const blocks = Array.isArray(data.blocks) ? data.blocks : []
      const streaming = data.status === 'running'
      const interrupted = data.status === 'interrupted'
      const settled = data.status === 'settled' && data.finalNode !== undefined && data.finalNode.messageId !== undefined
      const groupPart = props.groupPart
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const renderSlot = props.renderSlot
      const useDisclosure = props.useDisclosure
      const useGroupAction = props.useGroupAction
      const useTurnData = props.useTurnData
      const fileMentions = props.fileMentions
      const resolveFilePath = props.resolveFilePath
      const openFile = props.openFile
      const sessionId = props.sessionId

      const labels = useMemo(() => markdownLabels(t), [t])
      const pathImages = useMemo(() => ({ resolve: (value) => localPathMediaUrl(document.baseURI, value) }), [])

      const menu = typeof props.useContextMenu === 'function' ? props.useContextMenu() : undefined
      const getTriggerProps = menu && typeof menu.getTriggerProps === 'function' ? menu.getTriggerProps : undefined
      const getFileTriggerProps = useCallback((path) => {
        if (getTriggerProps === undefined || typeof resolveFilePath !== 'function') return undefined
        return getTriggerProps(() => ({ kind: 'file', value: { sessionId, path: resolveFilePath(path) } }))
      }, [getTriggerProps, sessionId, resolveFilePath])

      const turn = node && node.location && (node.location.kind === 'turn' || node.location.kind === 'step')
        ? node.location.turn
        : undefined
      const tail = typeof useTurnData === 'function' ? useTurnData('turn-tail') : undefined
      const owner = useMemo(() => {
        if (turn === undefined || turn === null || turn.status !== 'closed' || data.finalNode === undefined) return undefined
        if (!tail || !tail.closing || !tail.closing.finalNode || tail.closing.finalNode.seq !== data.finalNode.seq) return undefined
        return { turn, seq: data.finalNode.seq, openFile }
      }, [data.finalNode, openFile, tail, turn])
      const mentions = useMemo(() => {
        if (owner === undefined || typeof fileMentions !== 'function') return undefined
        try {
          return fileMentions(owner, getFileTriggerProps)
        } catch {
          return undefined
        }
      }, [fileMentions, owner, getFileTriggerProps])

      const turnProcess = props.turnProcess
      const reasoningHidden = turnProcess !== undefined && turnProcess !== null && turnProcess.foldable
        && groupPart !== 'reasoning'
        && turnProcess.spec !== undefined
        && turnProcess.spec.answerStep === data.step
        && turnProcess.spec.inlineReasoning === true
        && turnProcess.open !== true
      const revealProcess = useCallback(() => {
        if (turnProcess !== undefined && turnProcess !== null && typeof turnProcess.setOpen === 'function') turnProcess.setOpen(true)
      }, [turnProcess])

      const last = blocks.length - 1
      const hasVisible = streaming || interrupted === true || blocks.some((block) => block && block.kind !== 'tool-call')
      if (!hasVisible) return null

      const rendered = []
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i]
        if (!block) continue
        if (groupPart === 'reasoning' && block.kind !== 'reasoning') continue
        if (groupPart === 'response' && block.kind === 'reasoning') continue
        if (block.kind === 'text') {
          rendered.push(h(MarkdownText, {
            key: i,
            text: normalizeMathText(block.text),
            streaming,
            labels,
            fileMentions: mentions,
            pathImages,
            textInteractionSource: settled,
          }))
        } else if (block.kind === 'reasoning') {
          if (String(block.text).trim() === '') continue
          rendered.push(h(ProcessReasoning, {
            key: i,
            hidden: reasoningHidden,
            reveal: revealProcess,
            useGroupAction,
          }, h(ReasoningRow, {
            text: block.text,
            running: streaming && i === last,
            textInteractionSource: settled,
            useDisclosure,
            renderSlot,
            t,
          })))
        } else if (block.kind === 'image') {
          const start = i
          const group = [block]
          while (i + 1 < blocks.length) {
            const next = blocks[i + 1]
            if (!next || next.kind !== 'image') break
            group.push(next)
            i += 1
          }
          rendered.push(h(React.Fragment, { key: start }, renderSlot('conversation.chat.message.images', {
            images: group.map(({ attachment }) => ({ attachment })),
            loadImage: props.loadImage,
            align: 'start',
          })))
        } else if (block.kind === 'tool-call') {
          // Grouped into tool rows by ChatView; nothing to render here.
        } else {
          rendered.push(h(JsonBlock, {
            key: i,
            label: t('message.unknownBlock'),
            payload: block.block,
            truncatedLabel: (total) => t('json.truncated', { total }),
          }))
        }
      }

      const showStopped = interrupted === true
        && (groupPart === undefined || groupPart === 'response'
          || !blocks.some((block) => block && block.kind !== 'reasoning' && block.kind !== 'tool-call'))
      if (showStopped) rendered.push(h('span', { key: 'stopped', className: 'mr-stopped' }, t('message.stopped')))

      return h('div', { className: 'mr-root', 'data-streaming': streaming ? '' : undefined },
        h('div', { className: 'mr-body' }, rendered))
    })

    /** Plain-text fallback so a renderer defect never blanks the conversation. */
    function PlainFallback({ node }) {
      const data = (node && node.data) || {}
      const blocks = Array.isArray(data.blocks) ? data.blocks : []
      return h('div', { className: 'mr-root' },
        h('div', { className: 'mr-body' }, blocks.map((block, index) => (
          block && (block.kind === 'text' || block.kind === 'reasoning')
            ? h('p', { key: index, style: { whiteSpace: 'pre-wrap', margin: 0 } }, block.text)
            : null
        ))))
    }

    class RenderBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }

      static getDerivedStateFromError() {
        return { failed: true }
      }

      componentDidCatch(error) {
        console.error('[math-render] assistant renderer failed; showing plain text instead', error)
      }

      render() {
        if (this.state.failed) return this.props.fallback
        return this.props.children
      }
    }

    function GuardedAssistantStep(props) {
      return h(RenderBoundary, { fallback: h(PlainFallback, { node: props.node }) },
        h(AssistantStepView, props))
    }

    // ------------------------------------------------------------- settings UI

    const NS = 'math-render'
    const EN = {
      'mode.title': 'Math rendering mode',
      'mode.prompt': 'Safe — guide the model only',
      'mode.render': 'Thorough — also render $…$ in Chat',
      'mode.both': 'Both',
      'mode.hint.prompt': 'Adds one system-prompt section: new answers write formulas as \\( … \\) and \\[ … \\]. Existing messages stay unchanged.',
      'mode.hint.render': 'Rewrites $…$ and $$…$$ in assistant messages, including history. It replaces the built-in assistant renderer, so a Harness upgrade may need a plugin update.',
      'mode.hint.both': 'Guidance for new answers plus rewriting for existing ones. Same upgrade caveat as thorough mode.',
      'mode.summary': 'Math rendering: ',
      'mode.unavailable': 'This setting is read-only in the current composition.',
      'mode.writeFailed': 'Could not save the change. Reload the page and try again.',
      'mode.promptName': 'safe',
      'mode.renderName': 'thorough',
      'mode.bothName': 'safe + thorough',
      'page.title': 'Math rendering',
      'page.subtitle': 'Choose how the chat renderer treats LaTeX formulas.',
      'page.status.render': 'Status: thorough mode is on — Chat renders $…$ with this plugin.',
      'page.status.both': 'Status: safe + thorough is on — Chat renders $…$ with this plugin, and new answers also follow the prompt guidance.',
      'page.status.off': 'Status: safe mode — the built-in chat renderer is untouched.',
      'page.status.failed': 'Status: the renderer is not registered — the built-in renderer still wins. Reload the page, or tell the plugin author.',
      'page.preview.label': 'Preview',
      'page.preview.note': 'Only thorough mode applies this rewriting to real messages. Safe mode changes what the model writes next.',
    }
    const ZH = {
      'mode.title': '公式渲染模式',
      'mode.prompt': '稳妥：只引导模型',
      'mode.render': '彻底：接管聊天里的 $…$',
      'mode.both': '两者都开',
      'mode.hint.prompt': '只加一段系统提示：让模型以后把公式写成 \\( … \\)、\\[ … \\]。已有消息不变。',
      'mode.hint.render': '把助手消息里的 $…$、$$…$$ 改写成内置渲染器认识的写法，历史消息也生效。它替换了内置的助手消息渲染，DSH 升级后可能需要更新插件。',
      'mode.hint.both': '既加提示，也改写已有消息。升级风险同「彻底」模式。',
      'mode.summary': '公式渲染：',
      'mode.unavailable': '当前组合下该设置只读。',
      'mode.writeFailed': '保存失败，请刷新页面后重试。',
      'mode.promptName': '稳妥',
      'mode.renderName': '彻底',
      'mode.bothName': '稳妥 + 彻底',
      'page.title': '公式渲染',
      'page.subtitle': '选择聊天渲染器怎么处理 LaTeX 公式。',
      'page.status.render': '状态：彻底模式生效中 —— 聊天用本插件渲染 $…$。',
      'page.status.both': '状态：两者都开生效中 —— 聊天用本插件渲染 $…$，新回答也按系统提示写公式。',
      'page.status.off': '状态：稳妥模式 —— 内置聊天渲染器未改动。',
      'page.status.failed': '状态：渲染器没注册上 —— 内置渲染器还在生效。刷新页面再试，或把这个提示发给插件作者。',
      'page.preview.label': '预览',
      'page.preview.note': '只有彻底模式会把改写应用到真实消息；稳妥模式只影响模型之后怎么写。',
    }

    /** Build the bundle page's configuration cell. */
    function createSettingsView(t, setCellMode) {
      const names = { prompt: 'mode.promptName', render: 'mode.renderName', both: 'mode.bothName' }
      const nameOf = (mode) => t(names[mode] || names.prompt)
      return function MathSettings(props) {
        const form = props.form
        const state = form && form.state
        const current = state && state.value && typeof state.value.mode === 'string' ? state.value.mode : 'prompt'
        // Keep the renderer in step with the accepted value, including values
        // loaded after this page first rendered.
        React.useEffect(() => { setCellMode(current) }, [current])
        if (props.view === 'summary') return h('span', null, t('mode.summary') + nameOf(current))
        const editable = Boolean(state && state.status === 'ready' && state.writable)
        const [busy, setBusy] = React.useState(false)
        const [failed, setFailed] = React.useState(false)
        const change = (event) => {
          const next = event.target.value
          setCellMode(next, true)
          setBusy(true)
          setFailed(false)
          Promise.resolve(form.mutate([{ op: 'set', path: ['mode'], value: next }], state.revision))
            .then((accepted) => {
              if (!accepted) setFailed(true)
            }, () => {
              setFailed(true)
            })
            .then(() => {
              setBusy(false)
            })
        }
        return h('div', { className: 'mr-config' },
          h('label', { className: 'mr-config-title', htmlFor: 'mr-config-mode' }, t('mode.title')),
          h('select', {
            id: 'mr-config-mode',
            className: 'mr-config-select',
            value: current,
            disabled: !editable || busy,
            onChange: change,
          }, ['prompt', 'render', 'both'].map((mode) => h('option', { key: mode, value: mode }, t('mode.' + mode)))),
          h('p', { className: 'mr-config-hint' }, t('mode.hint.' + current)),
          editable ? null : h('p', { className: 'mr-config-note' }, t('mode.unavailable')),
          failed ? h('p', { className: 'mr-config-error', role: 'status' }, t('mode.writeFailed')) : null)
      }
    }

    /** Sidebar entry icon: a summation sign, drawn in the sidebar's own ink. */
    function MathPanelIcon({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 18
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 36 36',
        fill: 'none',
        'aria-hidden': true,
      }, h('path', {
        d: 'M25.5 9.5H11.5L19.5 18L11.5 26.5H25.5',
        stroke: 'currentColor',
        strokeWidth: 2.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    const PREVIEW_LABELS = {
      code: {
        copyLabel: 'Copy',
        copiedLabel: 'Copied',
        toolbarLabels: { codeLabel: 'Code', wrapLabel: 'Wrap', unwrapLabel: 'Unwrap' },
      },
      footnotes: 'Footnotes',
    }

    /**
     * Build the main-column settings page: mode cards, live status, and a preview
     * of the rewriting, so the effect is visible without sending a message.
     */
    function createPanel(t, api) {
      return function MathPanel() {
        const [mode, setMode] = React.useState(api.getMode)
        const [active, setActive] = React.useState(api.isRenderActive)
        const [failed, setFailed] = React.useState(false)
        React.useEffect(() => api.subscribe(() => {
          setMode(api.getMode())
          setActive(api.isRenderActive())
        }), [])
        const pick = (next) => {
          if (next === mode) return
          setFailed(false)
          Promise.resolve(api.setMode(next)).then((accepted) => {
            if (!accepted) setFailed(true)
          }, () => {
            setFailed(true)
          })
        }
        const cards = ['prompt', 'render', 'both'].map((value) => h('label', {
          key: value,
          className: 'mr-card',
          'data-active': mode === value ? '' : undefined,
        },
        h('input', {
          type: 'radio',
          name: 'mr-mode',
          className: 'mr-card-input',
          value,
          checked: mode === value,
          onChange: () => pick(value),
        }),
        h('span', { className: 'mr-card-body' },
          h('span', { className: 'mr-card-title' }, t('mode.' + value)),
          h('span', { className: 'mr-card-desc' }, t('mode.hint.' + value)))))
        return h('div', { className: 'mr-page' },
          h('header', { className: 'mr-page-head' },
            h('h1', { className: 'mr-page-title' }, t('page.title')),
            h('p', { className: 'mr-page-sub' }, t('page.subtitle'))),
          h('div', { className: 'mr-cards' }, cards),
          failed ? h('p', { className: 'mr-config-error' }, t('mode.writeFailed')) : null,
          h('p', {
            className: 'mr-status',
            'data-on': active ? '' : undefined,
            'data-failed': !active && (mode === 'render' || mode === 'both') ? '' : undefined,
          }, active ? t(mode === 'both' ? 'page.status.both' : 'page.status.render')
            : (mode === 'render' || mode === 'both' ? t('page.status.failed') : t('page.status.off'))),
          h('section', { className: 'mr-preview' },
            h('div', { className: 'mr-preview-label' }, t('page.preview.label')),
            h('code', { className: 'mr-preview-src' }, '质能方程 $E = mc^2$ 与 $\\alpha_i$'),
            h('div', { className: 'mr-preview-out' },
              h(MarkdownText, { text: normalizeMathText('质能方程 $E = mc^2$ 与 $\\alpha_i$'), labels: PREVIEW_LABELS })),
            h('p', { className: 'mr-preview-note' }, t('page.preview.note'))))
      }
    }

    // ----------------------------------------------------------------- styles

    const CSS = [
      '.mr-root{display:flex;flex-direction:column;font-size:var(--dsh-content-font-size,14px);line-height:calc(24px + var(--dsh-content-font-delta,0px));color:var(--dsw-alias-label-primary);}',
      '.mr-body{--mr-gap:16px;display:flex;flex-direction:column;gap:var(--mr-gap);min-width:0;}',
      '[data-chat-group-part="reasoning"] .mr-body{--mr-gap:4px;}',
      '.mr-body > [data-turn-process-inline][hidden],.mr-body > :empty:not([class]){margin-bottom:calc(-1 * var(--mr-gap));}',
      '.mr-body .md-table-wide{--mr-table-spare:max(0px, calc((100cqw - var(--dsh-chat-content-width)) / 2));--mr-table-lead:calc(var(--mr-table-spare) + min(var(--dsh-chat-content-width), 100cqw) - 100%);box-sizing:border-box;width:calc(100% + var(--mr-table-lead) + var(--mr-table-spare));max-width:none;margin-left:calc(-1 * var(--mr-table-lead));padding-left:var(--mr-table-lead);}',
      '.mr-body .md-table-wide > table{position:relative;z-index:1;}',
      '.mr-stopped{align-self:flex-start;padding:0 6px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:18px;}',
      '.mr-vh{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;}',
      '.mr-think{display:flex;flex-direction:column;min-width:0;}',
      '.mr-think:not([data-expanded]){contain:size layout;height:calc(24px + var(--dsh-content-font-delta,0px));}',
      '.mr-think-row{overflow:hidden;}',
      '.mr-think[data-expanded] [data-open] [data-disclosure-header]{position:sticky;top:0;z-index:1;background:var(--dsw-alias-bg-base);}',
      '.mr-think-leading{flex-shrink:0;}',
      '.mr-think-title{font-weight:400;}',
      '.mr-think-sep{flex:none;width:2px;height:2px;margin:0 8px;border-radius:1px;background:var(--dsw-alias-label-caption);}',
      '.mr-think-summary{min-width:0;overflow:hidden;flex:1 1 auto;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));white-space:nowrap;}',
      '.mr-think-summary-text{display:block;overflow:hidden;text-overflow:ellipsis;}',
      '.mr-think-summary[data-streaming]{mask-image:linear-gradient(to right, black calc(100% - 48px), transparent);}',
      '.mr-think-summary[data-streaming] .mr-think-summary-text{overflow:visible;text-overflow:clip;}',
      '.mr-think:not([data-preview]) .mr-think-sep,.mr-think:not([data-preview]) .mr-think-summary{display:none;}',
      '.mr-think-body{padding:4px 0 4px calc(22px + var(--dsh-content-font-delta,0px));min-width:0;}',
      '.mr-config{display:flex;flex-direction:column;gap:8px;padding:4px 0;max-width:560px;}',
      '.mr-config-title{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary);}',
      '.mr-config-select{align-self:flex-start;min-width:260px;height:30px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;}',
      '.mr-config-select:disabled{opacity:.6;}',
      '.mr-config-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.mr-config-note{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary);}',
      '.mr-config-error{margin:0;font-size:12px;color:var(--dsw-alias-state-error-primary);}',
      '.mr-page{display:flex;flex-direction:column;gap:20px;max-width:720px;margin:0 auto;padding:32px 24px 48px;box-sizing:border-box;width:100%;}',
      '.mr-page-head{display:flex;flex-direction:column;gap:6px;}',
      '.mr-page-title{margin:0;font-size:20px;line-height:28px;font-weight:600;color:var(--dsw-alias-label-primary);}',
      '.mr-page-sub{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);}',
      '.mr-cards{display:flex;flex-direction:column;gap:8px;}',
      '.mr-card{display:flex;align-items:flex-start;gap:12px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);cursor:pointer;}',
      '.mr-card:hover{border-color:var(--dsw-alias-border-l2);}',
      '.mr-card[data-active]{border-color:var(--dsw-alias-brand-primary);}',
      '.mr-card-input{margin:2px 0 0;flex:none;}',
      '.mr-card-body{display:flex;flex-direction:column;gap:4px;min-width:0;}',
      '.mr-card-title{font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);}',
      '.mr-card-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.mr-status{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.mr-status[data-on]{color:var(--dsw-alias-state-success-primary);}',
      '.mr-status[data-failed]{color:var(--dsw-alias-state-error-primary);}',
      '.mr-preview{display:flex;flex-direction:column;gap:10px;padding:16px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);}',
      '.mr-preview-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.mr-preview-src{align-self:flex-start;max-width:100%;overflow:auto;padding:4px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;}',
      '.mr-preview-out{font-size:14px;line-height:24px;color:var(--dsw-alias-label-primary);}',
      '.mr-preview-note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
    ].join('')

    function installStyles() {
      if (typeof document === 'undefined') return () => {}
      if (document.getElementById(STYLE_ID) !== null) return () => {}
      const element = document.createElement('style')
      element.id = STYLE_ID
      element.textContent = CSS
      document.head.appendChild(element)
      return () => { element.remove() }
    }

    // ------------------------------------------------------------ registration

    /** Plugins a Chat node renderer that normalizes dollar math in `render`/`both` mode. */
    function apply(ctx) {
      const forms = []
      const modeListeners = new Set()
      // The settings cell writes through the page owner; mirror that value here so
      // the renderer follows the user's choice even when no config form mirrors
      // the entry's namespace. The mirror also survives a page reload.
      let cellMode = readStoredMode()
      let userChosen = false
      let registration
      let fenceRegistration
      let lastError

      const notify = () => {
        for (const listener of [...modeListeners]) listener()
      }
      const readForms = () => {
        for (const form of forms) {
          try {
            const snapshot = form.getSnapshot()
            const value = snapshot && snapshot.value
            if (value && typeof value.mode === 'string') return value.mode
          } catch {
            // A disposed form just stops contributing.
          }
        }
        return undefined
      }
      const mode = () => {
        // Until the reader picks a mode, the Host value wins (it survives a
        // reinstall); afterwards the reader's own choice is authoritative, so a
        // slow or refused form write cannot freeze the panel.
        if (!userChosen) {
          const fromForms = readForms()
          if (fromForms !== undefined && fromForms !== cellMode) {
            cellMode = fromForms
            storeMode(fromForms)
          }
        }
        return cellMode ?? 'prompt'
      }
      const wantsRender = () => {
        const current = mode()
        return current === 'render' || current === 'both'
      }
      const sync = () => {
        const want = wantsRender()
        if (want && registration === undefined) {
          registration = ctx.slots.inject('conversation.chat.node', register)
        } else if (!want && registration !== undefined) {
          const off = registration
          registration = undefined
          off()
        }
        if (want && fenceRegistration === undefined) {
          fenceRegistration = ctx.slots.inject('conversation.chat.markdown.fence', registerFence)
        } else if (!want && fenceRegistration !== undefined) {
          const off = fenceRegistration
          fenceRegistration = undefined
          off()
        }
      }
      const onConfigChange = () => {
        // Bound to the form subscriptions only: notifying a listener that is
        // itself a notifier recursed until the stack overflowed.
        notify()
        sync()
      }
      const setCellMode = (next, chosen = false) => {
        if (chosen) userChosen = true
        if (next === cellMode) {
          notify()
          return
        }
        cellMode = next
        storeMode(next)
        notify()
        sync()
      }

      const register = () => {
        const inject = (sessionId) => ({
          fileMentions: (owner, getFileTriggerProps) => {
            const service = ctx.get('chatFileMentions')
            return service && typeof service.forClosing === 'function'
              ? service.forClosing(owner, sessionId, getFileTriggerProps)
              : undefined
          },
          resolveFilePath: sessionFilePath(ctx, sessionId),
        })
        const children = {
          'conversation.chat.reasoning.body': { kind: 'single', scope: 'session' },
          'conversation.chat.message.images': { kind: 'single', scope: 'session' },
        }
        // Lower priority wins a keyed cell, so a negative rank shadows Chat's own
        // renderer; degrade one option at a time instead of leaving it in charge.
        const attempts = [
          { priority: MODE_PRIORITY, children },
          { priority: MODE_PRIORITY },
          { children },
          {},
        ]
        for (const extra of attempts) {
          try {
            const off = ctx.slots.register({
              name: 'conversation.chat.node',
              key: 'assistant-step',
              locale: 'chat',
              inject,
              ...extra,
            }, GuardedAssistantStep)
            lastError = undefined
            return off
          } catch (error) {
            lastError = String((error && error.message) || error)
            console.warn('[math-render] slot rejected an option; retrying with fewer', extra, error)
          }
        }
        console.error('[math-render] could not register the assistant renderer; math stays raw', lastError)
        return () => {}
      }

      /** Layer for ```math fences: converts mhchem before the fence renders. */
      const registerFence = () => {
        try {
          return ctx.slots.register({
            name: 'conversation.chat.markdown.fence',
            key: 'math',
            id: 'math-render/chemistry',
            priority: MODE_PRIORITY,
          }, MathFenceLayer)
        } catch (error) {
          console.warn('[math-render] could not register the math fence layer', error)
          return () => {}
        }
      }

      ctx.effect(installStyles, 'math-render: styles')

      // Copy and the bundle page's configuration cell. The page renders this
      // cell between the description and the rows, so the mode is switchable
      // without editing the profile's patch file.
      let t = (key) => EN[key] ?? key
      const locale = ctx.get('locale')
      if (locale && typeof locale.register === 'function') {
        ctx.effect(() => locale.register(NS, { en: EN, zh: ZH }), 'math-render: dictionaries')
        try {
          const bound = locale.bind(NS)
          t = (key) => bound(key)
        } catch {
          // Bind failures keep the English fallback.
        }
      }
      const SettingsView = createSettingsView(t, setCellMode)
      ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: 'dsh-formula-render',
      }, SettingsView)), 'math-render: settings cell')

      // Shared mode API for the main panel and the sidebar entry.
      const subscribeMode = (listener) => {
        modeListeners.add(listener)
        return () => { modeListeners.delete(listener) }
      }
      const setMode = (next) => {
        const previous = cellMode
        setCellMode(next, true)
        for (const form of forms) {
          try {
            const snapshot = form.getSnapshot()
            if (snapshot && snapshot.writable) {
              return Promise.resolve(form.set('mode', next)).then((accepted) => {
                if (accepted) return true
                setCellMode(previous ?? 'prompt')
                return false
              }, () => {
                setCellMode(previous ?? 'prompt')
                return false
              })
            }
          } catch {
            // Try the next candidate namespace.
          }
        }
        setCellMode(previous ?? 'prompt')
        return Promise.resolve(false)
      }
      const api = {
        subscribe: subscribeMode,
        getMode: mode,
        setMode,
        isRenderActive: () => registration !== undefined,
      }
      const Panel = createPanel(t, api)
      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: 'math-render',
        order: 7,
        label: () => t('page.title'),
      }, MathPanelIcon)), 'math-render: sidebar entry')
      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: 'math-render',
      }, Panel)), 'math-render: main panel')

      ctx.effect(() => {
        const settings = ctx.get('configForms')
        const subscriptions = []
        if (settings && typeof settings.get === 'function') {
          for (const namespace of [ENTRY_ID, `include:${ENTRY_ID}`]) {
            try {
              const form = settings.get(namespace)
              forms.push(form)
              if (typeof form.subscribe === 'function') subscriptions.push(form.subscribe(onConfigChange))
            } catch {
              // Not served under this namespace; the other candidate may be.
            }
          }
        }
        sync()
        return () => {
          for (const unsubscribe of subscriptions) unsubscribe()
          if (registration !== undefined) {
            const off = registration
            registration = undefined
            off()
          }
          if (fenceRegistration !== undefined) {
            const off = fenceRegistration
            fenceRegistration = undefined
            off()
          }
          forms.length = 0
        }
      }, 'math-render: assistant step renderer')
    }

    return {
      inject: ['slots'],
      apply,
      __test: { normalizeMathText, looksLikeMath, resolveWorkspacePath, reasoningText, convertCe, applyChemistry },
    }
  },
})
