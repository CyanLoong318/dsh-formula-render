// Unit tests for the browser half's text normalization. The bundle is a
// factory-form browser artifact, so it is executed in a sandbox with a stubbed
// `react`, `document`, and module loader; only the pure helpers are exercised.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8')

function loadBundle() {
  let registration
  const storage = new Map()
  const react = {
    createElement: () => null,
    memo: (component) => component,
    useMemo: (factory) => factory(),
    useCallback: (callback) => callback,
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    Component: class Component {
      constructor(props) {
        this.props = props
        this.state = {}
      }
    },
    Fragment: function Fragment() {},
  }
  react.default = react
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (entry) => { registration = entry } },
      localStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => { storage.set(key, value) },
      },
    },
    console,
    URL,
    document: {
      baseURI: 'http://127.0.0.1:11655/',
      head: { appendChild() {} },
      getElementById: () => null,
      createElement: () => ({ remove() {} }),
    },
    require: (spec) => (spec === 'react' ? react : new Proxy({}, { get: () => () => null })),
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  assert.ok(registration, 'bundle registered a module loader entry')
  assert.equal(registration.id, 'dsh-formula-render')
  return registration.factory(sandbox.require).__test
}

const api = loadBundle()

test('single-dollar inline math becomes the backslash delimiters', () => {
  assert.equal(api.normalizeMathText('$E=mc^2$'), '\\(E=mc^2\\)')
  assert.equal(api.normalizeMathText('密度 $\\rho(x)$ 与 $\\alpha_i$'), '密度 \\(\\rho(x)\\) 与 \\(\\alpha_i\\)')
})

test('multi-line double-dollar block becomes display math', () => {
  assert.equal(api.normalizeMathText('$$\na+b\n$$'), '\\[\na+b\n\\]')
})

test('single-line double-dollar becomes inline math', () => {
  assert.equal(api.normalizeMathText('结论 $$a^2+b^2=c^2$$ 成立'), '结论 \\(a^2+b^2=c^2\\) 成立')
})

test('money and lone dollars are escaped, never paired', () => {
  assert.equal(api.normalizeMathText('$5 and $10'), '\\$5 and \\$10')
  assert.equal(api.normalizeMathText('价格 $100 和 $200'), '价格 \\$100 和 \\$200')
  assert.equal(api.normalizeMathText('再试 单个 $5'), '再试 单个 \\$5')
})

test('an authored escape is not escaped twice', () => {
  assert.equal(api.normalizeMathText('\\$100'), '\\$100')
})

test('code spans and fences keep their dollars', () => {
  const out = api.normalizeMathText('变量 `$x$` 与\n```bash\necho $HOME\n```\n但 $y^2$ 要渲染')
  assert.ok(out.includes('`$x$`'))
  assert.ok(out.includes('echo $HOME'))
  assert.ok(out.includes('\\(y^2\\)'))
})

test('chemistry becomes upright TeX with subscripts and arrows', () => {
  assert.equal(
    api.normalizeMathText('\\ce{CO2 + H2 <=> HCOOH}'),
    '\\(\\mathrm{CO}_{2} + \\mathrm{H}_{2} \\rightleftharpoons \\mathrm{HCOOH}\\)',
  )
})

test('chemistry charges, hydrates and isotopes', () => {
  assert.equal(api.normalizeMathText('\\ce{CO3^{2-}}'), '\\(\\mathrm{CO}_{3}^{2-}\\)')
  assert.equal(api.normalizeMathText('\\ce{Fe^3+}'), '\\(\\mathrm{Fe}^{3+}\\)')
  assert.equal(api.normalizeMathText('\\ce{CuSO4*5H2O}'), '\\(\\mathrm{CuSO}_{4}\\cdot5\\mathrm{H}_{2}\\mathrm{O}\\)')
  assert.equal(api.normalizeMathText('\\ce{^{14}C}'), '\\(^{14}\\mathrm{C}\\)')
})

test('chemistry keeps its escape markers and arrow conditions', () => {
  assert.equal(
    api.normalizeMathText('\\ce{CaCO3 ->[高温] CaO + CO2 ^}'),
    '\\(\\mathrm{CaCO}_{3} \\overset{\\text{高温}}{\\rightarrow} \\mathrm{CaO} + \\mathrm{CO}_{2} \\uparrow\\)',
  )
})

test('chemistry already inside math stays inline', () => {
  assert.equal(api.normalizeMathText('$c(\\ce{CO})$'), '\\(c(\\mathrm{CO})\\)')
})

test('chemistry inside code is left alone', () => {
  const out = api.normalizeMathText('`\\ce{CO2}` 与\n```\n\\ce{H2O}\n```')
  assert.ok(out.includes('`\\ce{CO2}`'))
  assert.ok(out.includes('\\ce{H2O}'))
})

test('an unbalanced chemistry group is left for the next stream chunk', () => {
  assert.equal(api.normalizeMathText('\\ce{CO2 + H2'), '\\ce{CO2 + H2')
})

test('prose that only looks like chemistry is untouched', () => {
  assert.equal(api.normalizeMathText('没有公式的一段话。'), '没有公式的一段话。')
})
