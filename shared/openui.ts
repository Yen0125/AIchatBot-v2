export type OpenUIValue =
  | string
  | number
  | boolean
  | null
  | OpenUIValue[]
  | { [key: string]: OpenUIValue }
  | OpenUIElement
  | OpenUIStateRef
  | OpenUIAction
  | OpenUIBinaryExpr

export interface OpenUIElement {
  __openui: 'element'
  type: string
  props: Record<string, OpenUIValue>
  statementId?: string
}

export interface OpenUIStateRef {
  __openui: 'state'
  name: string
}

export interface OpenUIAction {
  __openui: 'action'
  kind: 'set' | 'reset' | 'toAssistant' | 'custom'
  name: string
  args: OpenUIValue[]
}

export interface OpenUIBinaryExpr {
  __openui: 'concat'
  parts: OpenUIValue[]
}

export interface OpenUIComponentSpec {
  name: string
  aliases?: string[]
  description: string
  params: string[]
  signature: string
}

export interface OpenUIParseResult {
  root: OpenUIElement | null
  state: Record<string, OpenUIValue>
  errors: string[]
  statementCount: number
}

export interface MessageSegment {
  kind: 'markdown' | 'openui'
  content: string
}

export const openuiComponents: OpenUIComponentSpec[] = [
  // Layout & containers
  {
    name: 'Card',
    description: 'Elevated container grouping related content or interactive sections',
    params: ['children', 'title', 'subtitle'],
    signature: 'Card(children: Node[], title?: string, subtitle?: string)',
  },
  {
    name: 'Stack',
    description: 'Flex layout container for arranging child components vertically or horizontally',
    params: ['children', 'direction', 'gap'],
    signature: 'Stack(children: Node[], direction?: "vertical" | "horizontal", gap?: "sm" | "md" | "lg")',
  },
  {
    name: 'Grid',
    description: 'Responsive multi-column grid layout',
    params: ['children', 'columns'],
    signature: 'Grid(children: Node[], columns?: number)',
  },
  {
    name: 'Header',
    aliases: ['CardHeader'],
    description: 'Section or card header with title, optional subtitle, and optional badge',
    params: ['title', 'subtitle', 'badge'],
    signature: 'Header(title: string, subtitle?: string, badge?: string)',
  },
  {
    name: 'SectionBlock',
    description: 'Titled content section with optional description and child nodes',
    params: ['title', 'children', 'description'],
    signature: 'SectionBlock(title: string, children: Node[], description?: string)',
  },
  {
    name: 'Separator',
    aliases: ['Divider'],
    description: 'Horizontal divider with optional label',
    params: ['label'],
    signature: 'Separator(label?: string)',
  },
  {
    name: 'Tabs',
    description: 'Interactive tabbed container switching between Tab items client-side',
    params: ['items', 'defaultIndex'],
    signature: 'Tabs(items: Tab[], defaultIndex?: number)',
  },
  {
    name: 'Tab',
    description: 'Single tab panel inside Tabs',
    params: ['label', 'content'],
    signature: 'Tab(label: string, content: Node | Node[])',
  },
  {
    name: 'Accordion',
    description: 'Collapsible FAQ or detail sections',
    params: ['items'],
    signature: 'Accordion(items: AccordionItem[])',
  },
  {
    name: 'AccordionItem',
    description: 'Single expandable item inside Accordion',
    params: ['title', 'content', 'defaultOpen'],
    signature: 'AccordionItem(title: string, content: string | Node | Node[], defaultOpen?: boolean)',
  },

  // Typography & data display
  {
    name: 'Text',
    aliases: ['TextContent', 'MarkDownRenderer'],
    description: 'Formatted text or Markdown block',
    params: ['content', 'variant'],
    signature: 'Text(content: string, variant?: "body" | "muted" | "lead" | "small")',
  },
  {
    name: 'Callout',
    description: 'Highlighted notice or summary box',
    params: ['title', 'content', 'variant'],
    signature: 'Callout(title: string, content: string, variant?: "info" | "success" | "warning" | "danger")',
  },
  {
    name: 'Tag',
    aliases: ['Badge'],
    description: 'Compact status or category pill',
    params: ['label', 'variant'],
    signature: 'Tag(label: string, variant?: "default" | "accent" | "success" | "warning" | "danger" | "info")',
  },
  {
    name: 'TagBlock',
    description: 'Wrapping row of tags',
    params: ['tags'],
    signature: 'TagBlock(tags: (string | Tag)[])',
  },
  {
    name: 'CodeBlock',
    description: 'Syntax-styled code snippet with copy button',
    params: ['code', 'language', 'title'],
    signature: 'CodeBlock(code: string, language?: string, title?: string)',
  },
  {
    name: 'ListBlock',
    description: 'Structured list of items with optional title and checkable mode',
    params: ['items', 'title', 'ordered', 'checkable'],
    signature: 'ListBlock(items: (string | ListItem)[], title?: string, ordered?: boolean, checkable?: boolean)',
  },
  {
    name: 'ListItem',
    description: 'Single rich item inside ListBlock',
    params: ['title', 'description', 'badge', 'checked'],
    signature: 'ListItem(title: string, description?: string, badge?: string, checked?: boolean)',
  },
  {
    name: 'Steps',
    description: 'Sequential workflow or roadmap steps',
    params: ['items'],
    signature: 'Steps(items: Step[])',
  },
  {
    name: 'Step',
    description: 'Single step inside Steps',
    params: ['title', 'description', 'status'],
    signature: 'Step(title: string, description?: string, status?: "done" | "active" | "pending")',
  },
  {
    name: 'Progress',
    description: 'Visual progress bar with label and percentage',
    params: ['label', 'value', 'max', 'note'],
    signature: 'Progress(label: string, value: number, max?: number, note?: string)',
  },

  // Metrics, tables & charts
  {
    name: 'Metric',
    aliases: ['Stat'],
    description: 'KPI card displaying a headline number and optional change trend',
    params: ['label', 'value', 'delta', 'trend'],
    signature: 'Metric(label: string, value: string | number, delta?: string, trend?: "up" | "down" | "neutral")',
  },
  {
    name: 'MetricGrid',
    description: 'Responsive grid of Metric cards',
    params: ['items', 'columns'],
    signature: 'MetricGrid(items: Metric[], columns?: number)',
  },
  {
    name: 'Table',
    aliases: ['DataTable'],
    description: 'Interactive table with client-side search filter and sortable columns',
    params: ['columns', 'rows', 'title', 'searchable'],
    signature: 'Table(columns: string[], rows: (string | number | boolean)[][], title?: string, searchable?: boolean)',
  },
  {
    name: 'Series',
    description: 'Named numeric data series for BarChart or LineChart',
    params: ['name', 'values', 'color'],
    signature: 'Series(name: string, values: number[], color?: string)',
  },
  {
    name: 'BarChart',
    description: 'Interactive bar chart comparing numeric values across labels',
    params: ['labels', 'series', 'title', 'unit'],
    signature: 'BarChart(labels: string[], series: Series[], title?: string, unit?: string)',
  },
  {
    name: 'LineChart',
    description: 'Interactive line chart showing trends over time or categories',
    params: ['labels', 'series', 'title', 'unit'],
    signature: 'LineChart(labels: string[], series: Series[], title?: string, unit?: string)',
  },
  {
    name: 'PieChart',
    aliases: ['DonutChart'],
    description: 'Proportional donut/pie chart with percentages and legend',
    params: ['labels', 'values', 'title', 'unit'],
    signature: 'PieChart(labels: string[], values: number[], title?: string, unit?: string)',
  },

  // Forms & interactive controls
  {
    name: 'Form',
    description: 'Interactive form collecting field values and sending a structured message on submit',
    params: ['children', 'submitLabel', 'title', 'promptPrefix'],
    signature: 'Form(children: Node[], submitLabel?: string, title?: string, promptPrefix?: string)',
  },
  {
    name: 'Input',
    aliases: ['TextField'],
    description: 'Text or number input bound to an optional $state variable',
    params: ['name', 'label', 'placeholder', 'type', 'binding'],
    signature: 'Input(name: string, label: string, placeholder?: string, type?: "text" | "number" | "email" | "date", binding?: $var)',
  },
  {
    name: 'TextArea',
    description: 'Multi-line text field bound to an optional $state variable',
    params: ['name', 'label', 'placeholder', 'binding'],
    signature: 'TextArea(name: string, label: string, placeholder?: string, binding?: $var)',
  },
  {
    name: 'Select',
    description: 'Dropdown selector bound to an optional $state variable',
    params: ['name', 'label', 'options', 'binding'],
    signature: 'Select(name: string, label: string, options: string[], binding?: $var)',
  },
  {
    name: 'CheckBox',
    aliases: ['Switch'],
    description: 'Toggle checkbox bound to an optional $state boolean variable',
    params: ['name', 'label', 'binding'],
    signature: 'CheckBox(name: string, label: string, binding?: $var)',
  },
  {
    name: 'Slider',
    description: 'Numeric range slider bound to an optional $state variable',
    params: ['name', 'label', 'min', 'max', 'step', 'binding'],
    signature: 'Slider(name: string, label: string, min?: number, max?: number, step?: number, binding?: $var)',
  },
  {
    name: 'Button',
    description: 'Interactive button that triggers @Set, @Reset, or @ToAssistant',
    params: ['label', 'variant', 'action'],
    signature: 'Button(label: string, variant?: "primary" | "secondary" | "ghost", action?: Action)',
  },
  {
    name: 'Buttons',
    description: 'Horizontal row of action buttons',
    params: ['items'],
    signature: 'Buttons(items: Button[])',
  },
  {
    name: 'FollowUpBlock',
    aliases: ['Chips', 'OptionCards'],
    description: 'Clickable follow-up suggestion chips or option cards that send a prompt to MORU',
    params: ['items', 'title'],
    signature: 'FollowUpBlock(items: (string | { label: string, description?: string, prompt?: string })[], title?: string)',
  },
]

const componentSpecMap = new Map<string, OpenUIComponentSpec>()
for (const spec of openuiComponents) {
  componentSpecMap.set(spec.name, spec)
  if (spec.aliases) {
    for (const alias of spec.aliases) {
      componentSpecMap.set(alias, spec)
    }
  }
}

export function resolveComponentSpec(name: string): OpenUIComponentSpec | undefined {
  return componentSpecMap.get(name)
}

export function generateOpenUISystemPrompt(): string {
  const signatures = openuiComponents.map(spec => `- ${spec.signature} — ${spec.description}`).join('\n')
  return [
    'You support OpenUI (Thesys OpenUI Lang, https://github.com/thesysdev/openui) for Generative UI inside chat replies.',
    'When a reply benefits from structured visuals or interactive UI — such as dashboards, KPI metrics, comparisons, charts (BarChart/LineChart/PieChart), sortable tables, tabbed views, step-by-step plans, checklists, interactive forms, or clickable follow-up options — or when the user asks for charts, tables, forms, cards, dashboards, or OpenUI, embed an OpenUI Lang block wrapped in a ```openui fenced code block.',
    'For ordinary conversational replies, brief Q&A, or code explanations, respond in clean Markdown as usual (you may also combine brief Markdown text with a ```openui block).',
    '',
    'OpenUI Lang rules:',
    '1. Write one statement per line using `identifier = Expression`.',
    '2. Define `root = ...` as the top-level component (usually `Card(...)` or `Stack(...)`).',
    '3. Pass arguments positionally matching the component signatures below (or with `key=value` named arguments). Reference other symbols by identifier.',
    '4. Optional client-side reactive state uses `$name = initialValue` and actions `@Set($name, value)`, `@Reset($name)`, or `@ToAssistant("prompt text")` (supporting `+` string concatenation with `$vars`).',
    '5. Keep all text labels in the user’s language (default Traditional Chinese, Taiwan usage). Do not put triple backticks inside string literals.',
    '',
    'Available OpenUI components:',
    signatures,
    '',
    'Example ```openui block:',
    '```openui',
    'root = Card([header, metrics, chart, actions])',
    'header = Header("本季營運摘要", "1 月至 6 月趨勢", "即時總覽")',
    'metrics = MetricGrid([m1, m2, m3], 3)',
    'm1 = Metric("總營收", "NT$ 105 萬", "+18%", "up")',
    'm2 = Metric("活躍用戶", "3,420", "+12%", "up")',
    'm3 = Metric("轉換率", "4.8%", "+0.6%", "up")',
    'chart = BarChart(months, [revSeries], "月度營收 (千元)", "千元")',
    'months = ["1月", "2月", "3月", "4月", "5月", "6月"]',
    'revSeries = Series("營收", [120, 150, 140, 180, 210, 250])',
    'actions = FollowUpBlock(["分析成長原因", "產生下季預測表"], "想進一步了解？")',
    '```',
  ].join('\n')
}

export const openuiSystemPrompt = generateOpenUISystemPrompt()

export function isOpenUIElement(value: unknown): value is OpenUIElement {
  return Boolean(value && typeof value === 'object' && (value as { __openui?: unknown }).__openui === 'element')
}

export function isOpenUIStateRef(value: unknown): value is OpenUIStateRef {
  return Boolean(value && typeof value === 'object' && (value as { __openui?: unknown }).__openui === 'state')
}

export function isOpenUIAction(value: unknown): value is OpenUIAction {
  return Boolean(value && typeof value === 'object' && (value as { __openui?: unknown }).__openui === 'action')
}

export function isOpenUIBinaryExpr(value: unknown): value is OpenUIBinaryExpr {
  return Boolean(value && typeof value === 'object' && (value as { __openui?: unknown }).__openui === 'concat')
}

export function looksLikeRawOpenUI(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.includes('```')) return false
  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('//') && !line.startsWith('#'))
  if (!lines.length) return false
  const hasRoot = lines.some(line => /^root\s*=\s*[A-Z][A-Za-z0-9_]*\s*\(/.test(line))
  if (!hasRoot) return false
  const validStart = /^(\$?[A-Za-z_][A-Za-z0-9_]*)\s*=/.test(lines[0])
  return validStart
}

function isInsideQuotedString(source: string): boolean {
  let quote: '"' | "'" | null = null
  let escaped = false
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (quote) {
      if (ch === '\\') escaped = true
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    }
  }
  return quote !== null
}

export function splitOpenUISegments(content: string): MessageSegment[] {
  if (!content) return []
  if (looksLikeRawOpenUI(content)) {
    return [{ kind: 'openui', content: content.trim() }]
  }

  const lines = content.split(/\r?\n/)
  const segments: MessageSegment[] = []
  let markdownLines: string[] = []
  let openuiLines: string[] = []
  let inOpenUI = false
  let fenceTicks = 3
  let inOtherFence = false
  let otherFenceTicks = 3

  const flushMarkdown = () => {
    const text = markdownLines.join('\n')
    if (text.trim()) segments.push({ kind: 'markdown', content: text })
    markdownLines = []
  }

  const flushOpenUI = () => {
    const code = openuiLines.join('\n').trim()
    if (code) segments.push({ kind: 'openui', content: code })
    openuiLines = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (inOpenUI) {
      const closeMatch = /^(`{3,})\s*$/.exec(trimmed)
      if (closeMatch && closeMatch[1].length >= fenceTicks && !isInsideQuotedString(openuiLines.join('\n'))) {
        flushOpenUI()
        inOpenUI = false
      } else {
        openuiLines.push(line)
      }
      continue
    }

    if (inOtherFence) {
      markdownLines.push(line)
      const closeMatch = /^(`{3,})\s*$/.exec(trimmed)
      if (closeMatch && closeMatch[1].length >= otherFenceTicks) {
        inOtherFence = false
      }
      continue
    }

    const openMatch = /^(`{3,})\s*([A-Za-z0-9_-]*)\s*$/.exec(trimmed)
    if (openMatch) {
      const ticks = openMatch[1].length
      const lang = openMatch[2].toLowerCase()
      if (lang === 'openui' || lang === 'openui-lang') {
        flushMarkdown()
        inOpenUI = true
        fenceTicks = ticks
        continue
      }
      inOtherFence = true
      otherFenceTicks = ticks
    }

    markdownLines.push(line)
  }

  if (inOpenUI) {
    flushOpenUI()
  }
  flushMarkdown()

  return segments.length ? segments : [{ kind: 'markdown', content }]
}

// --- Lexer & Recursive-Descent Parser for OpenUI Lang ---

type TokenKind =
  | 'ident'
  | 'state'
  | 'action'
  | 'string'
  | 'number'
  | 'symbol'
  | 'newline'
  | 'eof'

interface Token {
  kind: TokenKind
  value: string
  line: number
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let line = 1
  const len = source.length

  while (i < len) {
    const ch = source[i]
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++
      continue
    }
    if (ch === '\n') {
      tokens.push({ kind: 'newline', value: '\n', line })
      line++
      i++
      continue
    }
    if ((ch === '/' && source[i + 1] === '/') || (ch === '#' && (tokens.length === 0 || tokens[tokens.length - 1].kind === 'newline'))) {
      while (i < len && source[i] !== '\n') i++
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      i++
      let out = ''
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < len) {
          const next = source[i + 1]
          if (next === 'n') out += '\n'
          else if (next === 't') out += '\t'
          else if (next === 'r') out += '\r'
          else out += next
          i += 2
        } else {
          if (source[i] === '\n') line++
          out += source[i]
          i++
        }
      }
      if (i < len && source[i] === quote) i++
      tokens.push({ kind: 'string', value: out, line })
      continue
    }
    if (ch === '$' && i + 1 < len && /[A-Za-z_]/.test(source[i + 1])) {
      let end = i + 1
      while (end < len && /[A-Za-z0-9_.]/.test(source[end])) end++
      tokens.push({ kind: 'state', value: source.slice(i, end), line })
      i = end
      continue
    }
    if (ch === '@' && i + 1 < len && /[A-Za-z_]/.test(source[i + 1])) {
      let end = i + 1
      while (end < len && /[A-Za-z0-9_]/.test(source[end])) end++
      tokens.push({ kind: 'action', value: source.slice(i + 1, end), line })
      i = end
      continue
    }
    if ((ch === '-' && i + 1 < len && /[0-9]/.test(source[i + 1])) || /[0-9]/.test(ch)) {
      let end = i + 1
      while (end < len && /[0-9.]/.test(source[end])) end++
      tokens.push({ kind: 'number', value: source.slice(i, end), line })
      i = end
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1
      while (end < len && /[A-Za-z0-9_]/.test(source[end])) end++
      tokens.push({ kind: 'ident', value: source.slice(i, end), line })
      i = end
      continue
    }
    if ('=()[]{}:,+'.includes(ch)) {
      tokens.push({ kind: 'symbol', value: ch, line })
      i++
      continue
    }
    i++
  }

  tokens.push({ kind: 'eof', value: '', line })
  return tokens
}

type RawExpr =
  | { kind: 'literal'; value: string | number | boolean | null }
  | { kind: 'ref'; name: string }
  | { kind: 'state'; name: string }
  | { kind: 'array'; items: RawExpr[] }
  | { kind: 'object'; entries: [string, RawExpr][] }
  | { kind: 'call'; callee: string; positional: RawExpr[]; named: [string, RawExpr][] }
  | { kind: 'action'; name: string; args: RawExpr[] }
  | { kind: 'concat'; parts: RawExpr[] }

class Parser {
  private pos = 0
  readonly errors: string[] = []

  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]
  }

  private next(): Token {
    const token = this.peek()
    if (this.pos < this.tokens.length - 1) this.pos++
    return token
  }

  private skipNewlines() {
    while (this.peek().kind === 'newline') this.next()
  }

  private matchSymbol(sym: string): boolean {
    if (this.peek().kind === 'symbol' && this.peek().value === sym) {
      this.next()
      return true
    }
    return false
  }

  parseProgram(): { statements: { name: string; isState: boolean; expr: RawExpr }[] } {
    const statements: { name: string; isState: boolean; expr: RawExpr }[] = []
    this.skipNewlines()
    while (this.peek().kind !== 'eof') {
      const tok = this.peek()
      if ((tok.kind === 'ident' || tok.kind === 'state') && this.peek(1).kind === 'symbol' && this.peek(1).value === '=') {
        const isState = tok.kind === 'state'
        const name = tok.value
        this.next()
        this.next()
        this.skipNewlines()
        const expr = this.parseExpression()
        statements.push({ name, isState, expr })
      } else {
        // Recover by skipping unrecognized tokens until next newline
        this.errors.push(`第 ${tok.line} 行無法辨識語法：${tok.value || tok.kind}`)
        while (this.peek().kind !== 'newline' && this.peek().kind !== 'eof') this.next()
      }
      this.skipNewlines()
    }
    return { statements }
  }

  private parseExpression(): RawExpr {
    let left = this.parsePrimary()
    const parts: RawExpr[] = [left]
    while (this.peek().kind === 'symbol' && this.peek().value === '+') {
      this.next()
      this.skipNewlines()
      parts.push(this.parsePrimary())
    }
    if (parts.length > 1) {
      return { kind: 'concat', parts }
    }
    return left
  }

  private parsePrimary(): RawExpr {
    const tok = this.peek()
    if (tok.kind === 'string') {
      this.next()
      return { kind: 'literal', value: tok.value }
    }
    if (tok.kind === 'number') {
      this.next()
      const num = Number(tok.value)
      return { kind: 'literal', value: Number.isFinite(num) ? num : 0 }
    }
    if (tok.kind === 'state') {
      this.next()
      return { kind: 'state', name: tok.value }
    }
    if (tok.kind === 'action') {
      this.next()
      const args: RawExpr[] = []
      if (this.matchSymbol('(')) {
        this.skipNewlines()
        while (this.peek().kind !== 'eof' && !(this.peek().kind === 'symbol' && this.peek().value === ')')) {
          args.push(this.parseExpression())
          this.skipNewlines()
          if (!this.matchSymbol(',')) break
          this.skipNewlines()
        }
        this.matchSymbol(')')
      }
      return { kind: 'action', name: tok.value, args }
    }
    if (tok.kind === 'symbol' && tok.value === '[') {
      this.next()
      const items: RawExpr[] = []
      this.skipNewlines()
      while (this.peek().kind !== 'eof' && !(this.peek().kind === 'symbol' && this.peek().value === ']')) {
        items.push(this.parseExpression())
        this.skipNewlines()
        if (!this.matchSymbol(',')) break
        this.skipNewlines()
      }
      this.matchSymbol(']')
      return { kind: 'array', items }
    }
    if (tok.kind === 'symbol' && tok.value === '{') {
      this.next()
      const entries: [string, RawExpr][] = []
      this.skipNewlines()
      while (this.peek().kind !== 'eof' && !(this.peek().kind === 'symbol' && this.peek().value === '}')) {
        const keyTok = this.peek()
        if (keyTok.kind !== 'ident' && keyTok.kind !== 'string') break
        this.next()
        this.skipNewlines()
        if (!this.matchSymbol(':')) this.matchSymbol('=')
        this.skipNewlines()
        const val = this.parseExpression()
        entries.push([keyTok.value, val])
        this.skipNewlines()
        if (!this.matchSymbol(',')) break
        this.skipNewlines()
      }
      this.matchSymbol('}')
      return { kind: 'object', entries }
    }
    if (tok.kind === 'ident') {
      this.next()
      if (tok.value === 'true') return { kind: 'literal', value: true }
      if (tok.value === 'false') return { kind: 'literal', value: false }
      if (tok.value === 'null' || tok.value === 'undefined') return { kind: 'literal', value: null }
      if (this.matchSymbol('(')) {
        const positional: RawExpr[] = []
        const named: [string, RawExpr][] = []
        this.skipNewlines()
        while (this.peek().kind !== 'eof' && !(this.peek().kind === 'symbol' && this.peek().value === ')')) {
          const maybeKey = this.peek()
          const afterKey = this.peek(1)
          if (maybeKey.kind === 'ident' && afterKey.kind === 'symbol' && (afterKey.value === '=' || afterKey.value === ':')) {
            this.next()
            this.next()
            this.skipNewlines()
            named.push([maybeKey.value, this.parseExpression()])
          } else {
            positional.push(this.parseExpression())
          }
          this.skipNewlines()
          if (!this.matchSymbol(',')) break
          this.skipNewlines()
        }
        this.matchSymbol(')')
        return { kind: 'call', callee: tok.value, positional, named }
      }
      return { kind: 'ref', name: tok.value }
    }

    this.errors.push(`第 ${tok.line} 行預期值，但收到「${tok.value || tok.kind}」`)
    if (tok.kind !== 'eof') this.next()
    return { kind: 'literal', value: null }
  }
}

export function parseOpenUI(source: string): OpenUIParseResult {
  const tokens = tokenize(source)
  const parser = new Parser(tokens)
  const { statements } = parser.parseProgram()
  const errors = [...parser.errors]

  const symbols = new Map<string, RawExpr>()
  const stateDecls: [string, RawExpr][] = []
  let firstElementName: string | undefined

  for (const stmt of statements) {
    if (stmt.isState) {
      stateDecls.push([stmt.name, stmt.expr])
    } else {
      symbols.set(stmt.name, stmt.expr)
      if (!firstElementName && stmt.expr.kind === 'call') {
        firstElementName = stmt.name
      }
    }
  }

  const resolving = new Set<string>()
  const memo = new Map<string, OpenUIValue>()

  function evaluate(expr: RawExpr, statementId?: string): OpenUIValue {
    switch (expr.kind) {
      case 'literal':
        return expr.value
      case 'state':
        return { __openui: 'state', name: expr.name }
      case 'ref': {
        if (memo.has(expr.name)) return memo.get(expr.name)!
        const target = symbols.get(expr.name)
        if (!target) {
          errors.push(`找不到參照的符號：${expr.name}`)
          return null
        }
        if (resolving.has(expr.name)) {
          errors.push(`偵測到循環參照：${expr.name}`)
          return null
        }
        resolving.add(expr.name)
        const resolved = evaluate(target, expr.name)
        resolving.delete(expr.name)
        memo.set(expr.name, resolved)
        return resolved
      }
      case 'array':
        return expr.items.map(item => evaluate(item))
      case 'object': {
        const obj: Record<string, OpenUIValue> = {}
        for (const [key, value] of expr.entries) {
          obj[key] = evaluate(value)
        }
        return obj
      }
      case 'concat':
        return { __openui: 'concat', parts: expr.parts.map(part => evaluate(part)) }
      case 'action': {
        const lower = expr.name.toLowerCase()
        const kind: OpenUIAction['kind'] = lower === 'set'
          ? 'set'
          : lower === 'reset'
            ? 'reset'
            : lower === 'toassistant' || lower === 'send' || lower === 'prompt'
              ? 'toAssistant'
              : 'custom'
        return {
          __openui: 'action',
          kind,
          name: expr.name,
          args: expr.args.map(arg => evaluate(arg)),
        }
      }
      case 'call': {
        if (expr.callee === 'Action') {
          const evaluatedArgs = expr.positional.map(arg => evaluate(arg))
          const first = evaluatedArgs[0]
          if (isOpenUIAction(first)) return first
          return {
            __openui: 'action',
            kind: 'toAssistant',
            name: 'ToAssistant',
            args: evaluatedArgs,
          }
        }
        const spec = resolveComponentSpec(expr.callee)
        const canonicalName = spec?.name ?? expr.callee
        const params = spec?.params ?? []
        const props: Record<string, OpenUIValue> = {}

        // If a single object literal was passed (e.g., Card({ title: "...", children: [...] })), merge its keys cleanly
        if (expr.positional.length === 1 && expr.named.length === 0 && expr.positional[0].kind === 'object' && params.length > 0) {
          const objVal = evaluate(expr.positional[0])
          if (objVal && typeof objVal === 'object' && !Array.isArray(objVal) && !('__openui' in objVal)) {
            Object.assign(props, objVal)
          }
        } else {
          expr.positional.forEach((arg, index) => {
            const key = params[index] ?? `arg${index}`
            props[key] = evaluate(arg)
          })
        }
        for (const [key, arg] of expr.named) {
          props[key] = evaluate(arg)
        }
        return {
          __openui: 'element',
          type: canonicalName,
          props,
          statementId,
        }
      }
    }
  }

  const state: Record<string, OpenUIValue> = {}
  for (const [name, expr] of stateDecls) {
    state[name] = evaluate(expr)
  }

  const rootKey = symbols.has('root') ? 'root' : firstElementName
  let root: OpenUIElement | null = null
  if (rootKey) {
    const val = evaluate({ kind: 'ref', name: rootKey }, rootKey)
    if (isOpenUIElement(val)) {
      root = val
    } else if (Array.isArray(val)) {
      root = { __openui: 'element', type: 'Stack', props: { children: val }, statementId: rootKey }
    }
  }

  return {
    root,
    state,
    errors,
    statementCount: statements.length,
  }
}
