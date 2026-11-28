/**
 * dsh-formula-render — Host half.
 *
 * Teaches the model the math syntax this build of the Web Chat renderer really
 * understands (`\(…\)`, `\[…\]`, ```math fences) instead of the `$…$` / `$$…$$`
 * spelling it cannot parse, and exposes the mode as a live setting the browser
 * half reads through `configForms`.
 */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

/** Settings namespace and Loader entry id; the browser half reads the same id. */
export const ENTRY_ID = 'math-render'

/** Model-facing guidance. */
const GUIDANCE = [
  '## Math formatting',
  'Write math with these delimiters; the chat renderer always handles them:',
  '- inline math: \\( … \\)',
  '- display math: \\[ … \\] on its own lines, or a fenced ```math block',
  'Single-line $ … $ also renders, but multi-line $$ … $$ blocks and streaming output do not, so prefer the forms above.',
  'For chemistry, write plain LaTeX such as \\mathrm{H_2O} and \\rightarrow; do not use \\ce{…}, because the renderer does not load the mhchem extension.',
  'Literal prices and other dollar signs need no special handling.',
].join('\n')

/**
 * Resolve schemastery from the running harness first: a profile-installed
 * plugin is linked into the profile, whose own require anchor does not carry
 * it. A missing schema only costs the settings form, never the plugin.
 */
function loadSchemastery() {
  const anchors = []
  const argv1 = typeof process !== 'undefined' && process.argv ? process.argv[1] : undefined
  if (typeof argv1 === 'string' && argv1 !== '') {
    try {
      anchors.push(pathToFileURL(argv1).href)
    } catch {
      // Unusable argv[1]: skip that anchor.
    }
  }
  anchors.push(import.meta.url)
  for (const anchor of anchors) {
    try {
      const module = createRequire(anchor)('@deepseek-ai/schemastery')
      if (module) return module.default || module
    } catch {
      // Not resolvable from this anchor: try the next one.
    }
  }
  return undefined
}

const Schema = loadSchemastery()

function supportsVolatile(schema) {
  if (!schema) return false
  try {
    return typeof schema.boolean().volatile === 'function'
  } catch {
    return false
  }
}

/**
 * Live, user-editable values.
 * - `prompt`: only add the formatting guidance (default, safest).
 * - `render`: only make the browser render `$…$` math.
 * - `both`: do both.
 */
export const Config = supportsVolatile(Schema)
  ? Schema.object({
    mode: Schema.union(['prompt', 'render', 'both']).default('prompt')
      .description('prompt: guide the model to renderable math syntax. render: make Chat display $…$ math. both: do both.')
      .volatile(),
    prompt: Schema.string().default('')
      .description('Optional replacement for the built-in math formatting guidance (prompt and both modes).')
      .volatile(),
  })
  : undefined

/** Required service: prompt assembly. */
export const inject = ['systemPrompt']

/**
 * Register the guidance section. Volatile fields are read per assembly, so a
 * settings edit applies without restarting the plugin.
 * @param ctx - plugin context.
 * @param config - live plugin configuration.
 */
export function apply(ctx, config) {
  const live = (field, fallback) => {
    try {
      const value = field && typeof field.get === 'function' ? field.get() : field
      return value === undefined || value === null ? fallback : value
    } catch {
      return fallback
    }
  }
  const mode = () => String(live(config && config.mode, 'prompt'))
  const text = () => {
    const current = mode()
    if (current !== 'prompt' && current !== 'both') return ''
    const custom = live(config && config.prompt, '')
    return typeof custom === 'string' && custom.trim() !== '' ? custom : GUIDANCE
  }
  ctx.effect(() => ctx.systemPrompt.section({
    name: `${ENTRY_ID}:math-formatting`,
    order: 9000,
    text,
    interpolate: false,
  }), 'math-render: math formatting guidance')
}
