<script lang="ts">
import MarkdownIt from 'markdown-it'

const openuiMarkdown = new MarkdownIt({ html: false, breaks: true })
openuiMarkdown.renderer.rules.image = (tokens, index) => openuiMarkdown.utils.escapeHtml(tokens[index].content) || '（圖片）'
const defaultLinkOpen = openuiMarkdown.renderer.rules.link_open
openuiMarkdown.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet('href') ?? ''
  if (/^https?:\/\//i.test(href)) {
    tokens[idx].attrSet('target', '_blank')
    tokens[idx].attrSet('rel', 'noopener noreferrer')
  }
  return defaultLinkOpen ? defaultLinkOpen(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
}

const chartPalette = ['#6c43d7', '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444']
</script>

<script setup lang="ts">
import { computed, defineComponent, h, reactive, shallowReactive, watch, type VNode, type VNodeChild } from 'vue'
import {
  isOpenUIAction,
  isOpenUIBinaryExpr,
  isOpenUIElement,
  isOpenUIStateRef,
  parseOpenUI,
  type OpenUIAction,
  type OpenUIElement,
  type OpenUIValue,
} from '../shared/openui'

const props = defineProps<{ source: string }>()
const emit = defineEmits<{ action: [prompt: string] }>()

const parsed = computed(() => parseOpenUI(props.source))

const initialState: Record<string, OpenUIValue> = {}
const state = shallowReactive<Record<string, OpenUIValue>>({})
const localFields = reactive<Record<string, string | number | boolean>>({})
const fieldRegistry = new Map<string, { label: string; binding?: string; fallback: string | number | boolean }>()
const activeTabs = reactive<Record<string, number>>({})
const openAccordions = reactive<Record<string, boolean>>({})
const tableQueries = reactive<Record<string, string>>({})
const tableSorts = reactive<Record<string, { column: number; asc: boolean }>>({})
const checkedListItems = reactive<Record<string, boolean>>({})
const copiedBlocks = reactive<Record<string, boolean>>({})
const submittedForms = reactive<Record<string, boolean>>({})

watch(
  parsed,
  result => {
    fieldRegistry.clear()
    for (const key of Object.keys(state)) delete state[key]
    for (const key of Object.keys(initialState)) delete initialState[key]
    for (const key of Object.keys(localFields)) delete localFields[key]
    for (const [key, value] of Object.entries(result.state)) {
      initialState[key] = value
      state[key] = value
    }
  },
  { immediate: true },
)

function resolveValue(value: OpenUIValue | undefined): OpenUIValue {
  if (value === undefined) return null
  if (isOpenUIStateRef(value)) {
    return value.name in state ? state[value.name] : ''
  }
  if (isOpenUIBinaryExpr(value)) {
    return value.parts.map(part => toText(resolveValue(part))).join('')
  }
  return value
}

function toText(value: OpenUIValue | undefined): string {
  const resolved = resolveValue(value)
  if (resolved === null || resolved === undefined) return ''
  if (typeof resolved === 'string') return resolved
  if (typeof resolved === 'number' || typeof resolved === 'boolean') return String(resolved)
  return ''
}

function toNumber(value: OpenUIValue | undefined, fallback = 0): number {
  const resolved = resolveValue(value)
  if (typeof resolved === 'number' && Number.isFinite(resolved)) return resolved
  if (typeof resolved === 'string') {
    const num = Number(resolved)
    if (Number.isFinite(num)) return num
  }
  return fallback
}

function toBoolean(value: OpenUIValue | undefined, fallback = false): boolean {
  const resolved = resolveValue(value)
  if (typeof resolved === 'boolean') return resolved
  if (typeof resolved === 'string') {
    if (resolved.toLowerCase() === 'true') return true
    if (resolved.toLowerCase() === 'false') return false
  }
  return fallback
}

function toArray(value: OpenUIValue | undefined): OpenUIValue[] {
  const resolved = resolveValue(value)
  if (Array.isArray(resolved)) return resolved
  if (resolved === null || resolved === undefined) return []
  return [resolved]
}

function getBindingName(binding: OpenUIValue | undefined): string | undefined {
  if (isOpenUIStateRef(binding)) return binding.name
  if (typeof binding === 'string' && binding.startsWith('$')) return binding
  return undefined
}

function readFieldValue(name: string, label: string, binding: OpenUIValue | undefined, fallback: string | number | boolean): string | number | boolean {
  const bindingName = getBindingName(binding)
  fieldRegistry.set(name, { label, binding: bindingName, fallback })
  if (bindingName) {
    const current = bindingName in state ? state[bindingName] : fallback
    return typeof current === 'string' || typeof current === 'number' || typeof current === 'boolean' ? current : fallback
  }
  return name in localFields ? localFields[name] : fallback
}

function writeFieldValue(name: string, label: string, binding: OpenUIValue | undefined, value: string | number | boolean) {
  const bindingName = getBindingName(binding)
  fieldRegistry.set(name, { label, binding: bindingName, fallback: value })
  if (bindingName) {
    state[bindingName] = value
  } else {
    localFields[name] = value
  }
}

function runAction(action: OpenUIValue | undefined, fallbackPrompt?: string) {
  if (!action) {
    if (fallbackPrompt) emit('action', fallbackPrompt)
    return
  }
  if (typeof action === 'string') {
    const trimmed = action.trim()
    if (trimmed) emit('action', trimmed)
    return
  }
  if (!isOpenUIAction(action)) {
    const text = toText(action).trim()
    if (text) emit('action', text)
    return
  }
  executeOpenUIAction(action)
}

function executeOpenUIAction(action: OpenUIAction) {
  if (action.kind === 'set') {
    const target = action.args[0]
    const bindingName = getBindingName(target)
    if (bindingName) {
      state[bindingName] = resolveValue(action.args[1])
    }
    return
  }
  if (action.kind === 'reset') {
    const target = action.args[0]
    const bindingName = getBindingName(target)
    if (bindingName) {
      state[bindingName] = bindingName in initialState ? initialState[bindingName] : ''
    } else {
      for (const key of Object.keys(state)) {
        state[key] = key in initialState ? initialState[key] : ''
      }
    }
    return
  }
  const message = action.args.map(arg => toText(arg)).filter(Boolean).join(' ').trim()
  if (message) emit('action', message)
}

function copyCode(blockKey: string, code: string) {
  if (!navigator.clipboard) return
  void navigator.clipboard.writeText(code).then(() => {
    copiedBlocks[blockKey] = true
    window.setTimeout(() => {
      copiedBlocks[blockKey] = false
    }, 1800)
  }).catch(() => {
    // Ignore clipboard errors in restricted frames.
  })
}

function collectFieldNames(node: OpenUIValue, bucket: Set<string>) {
  if (Array.isArray(node)) {
    for (const item of node) collectFieldNames(item, bucket)
    return
  }
  if (!isOpenUIElement(node)) return
  if (['Input', 'TextArea', 'Select', 'CheckBox', 'Slider'].includes(node.type)) {
    const name = toText(node.props.name)
    if (name) bucket.add(name)
  }
  for (const val of Object.values(node.props)) {
    collectFieldNames(val, bucket)
  }
}

interface ParsedSeries {
  name: string
  values: number[]
  color: string
}

function extractSeries(raw: OpenUIValue | undefined): ParsedSeries[] {
  const items = toArray(raw)
  return items.map((item, idx): ParsedSeries => {
    const defaultColor = chartPalette[idx % chartPalette.length]
    if (isOpenUIElement(item)) {
      const name = toText(item.props.name) || `數列 ${idx + 1}`
      const values = toArray(item.props.values).map(v => toNumber(v, 0))
      const color = toText(item.props.color) || defaultColor
      return { name, values, color }
    }
    if (item && typeof item === 'object' && !Array.isArray(item) && !('__openui' in item)) {
      const record = item as Record<string, OpenUIValue>
      const name = toText(record.name) || `數列 ${idx + 1}`
      const values = toArray(record.values ?? record.data).map(v => toNumber(v, 0))
      const color = toText(record.color) || defaultColor
      return { name, values, color }
    }
    return { name: `數列 ${idx + 1}`, values: [], color: defaultColor }
  }).filter(series => series.values.length > 0)
}

function renderMarkdownHtml(text: string): VNode {
  return h('div', {
    class: 'openui-markdown markdown',
    innerHTML: openuiMarkdown.render(text),
  })
}

function renderChildren(value: OpenUIValue | undefined, path: string): VNodeChild[] {
  const items = toArray(value)
  return items.map((item, index) => renderNode(item, `${path}.${index}`))
}

function renderBarChart(el: OpenUIElement, path: string): VNode {
  const title = toText(el.props.title)
  const unit = toText(el.props.unit)
  const labels = toArray(el.props.labels).map(v => toText(v))
  const series = extractSeries(el.props.series)
  const allValues = series.flatMap(s => s.values)
  const maxVal = Math.max(1, ...allValues, 0)
  const count = Math.max(labels.length, ...series.map(s => s.values.length), 1)
  const width = Math.max(360, count * 68 + 64)
  const height = 220
  const padLeft = 46
  const padRight = 18
  const padTop = 22
  const padBottom = 38
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom
  const groupW = plotW / count
  const innerW = Math.max(16, groupW * 0.7)
  const barW = Math.max(8, innerW / Math.max(1, series.length) - 3)

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const y = padTop + plotH * (1 - ratio)
    const tick = Math.round(maxVal * ratio * 10) / 10
    return h('g', { key: `grid-${ratio}` }, [
      h('line', { x1: padLeft, y1: y, x2: width - padRight, y2: y, class: 'openui-chart-grid' }),
      h('text', { x: padLeft - 8, y: y + 4, 'text-anchor': 'end', class: 'openui-chart-axis' }, String(tick)),
    ])
  })

  const bars: VNode[] = []
  for (let i = 0; i < count; i++) {
    const groupX = padLeft + i * groupW + (groupW - innerW) / 2
    series.forEach((s, sIdx) => {
      const val = s.values[i] ?? 0
      const barH = Math.max(0, (val / maxVal) * plotH)
      const x = groupX + sIdx * (barW + 3)
      const y = padTop + plotH - barH
      const label = labels[i] ?? `#${i + 1}`
      bars.push(
        h('g', { key: `bar-${i}-${sIdx}` }, [
          h('rect', { x, y, width: barW, height: Math.max(2, barH), rx: 4, fill: s.color, class: 'openui-chart-bar' }, [
            h('title', `${label} · ${s.name}: ${val}${unit ? ` ${unit}` : ''}`),
          ]),
          series.length <= 2
            ? h('text', { x: x + barW / 2, y: Math.max(12, y - 5), 'text-anchor': 'middle', class: 'openui-chart-val' }, String(val))
            : null,
        ]),
      )
    })
    const label = labels[i] ?? `#${i + 1}`
    bars.push(
      h('text', {
        key: `lbl-${i}`,
        x: padLeft + i * groupW + groupW / 2,
        y: height - 14,
        'text-anchor': 'middle',
        class: 'openui-chart-axis',
      }, label.length > 10 ? `${label.slice(0, 9)}…` : label),
    )
  }

  return h('div', { class: 'openui-chart-card', 'data-openui-path': path }, [
    title ? h('div', { class: 'openui-chart-header' }, [h('h4', title), unit ? h('span', { class: 'openui-chart-unit' }, unit) : null]) : null,
    h('div', { class: 'openui-chart-scroll' }, [
      h('svg', { viewBox: `0 0 ${width} ${height}`, class: 'openui-chart-svg', role: 'img', 'aria-label': title || '長條圖' }, [
        ...gridLines,
        ...bars,
      ]),
    ]),
    series.length > 0
      ? h('div', { class: 'openui-chart-legend' }, series.map(s =>
        h('span', { class: 'openui-legend-item', key: s.name }, [
          h('i', { style: { background: s.color } }),
          s.name,
        ]),
      ))
      : null,
  ])
}

function renderLineChart(el: OpenUIElement, path: string): VNode {
  const title = toText(el.props.title)
  const unit = toText(el.props.unit)
  const labels = toArray(el.props.labels).map(v => toText(v))
  const series = extractSeries(el.props.series)
  const allValues = series.flatMap(s => s.values)
  const maxVal = Math.max(1, ...allValues)
  const minVal = Math.min(0, ...allValues)
  const span = Math.max(1, maxVal - minVal)
  const count = Math.max(labels.length, ...series.map(s => s.values.length), 2)
  const width = Math.max(360, count * 64 + 64)
  const height = 220
  const padLeft = 46
  const padRight = 22
  const padTop = 22
  const padBottom = 38
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom
  const stepX = count > 1 ? plotW / (count - 1) : plotW

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const y = padTop + plotH * (1 - ratio)
    const tick = Math.round((minVal + span * ratio) * 10) / 10
    return h('g', { key: `lgrid-${ratio}` }, [
      h('line', { x1: padLeft, y1: y, x2: width - padRight, y2: y, class: 'openui-chart-grid' }),
      h('text', { x: padLeft - 8, y: y + 4, 'text-anchor': 'end', class: 'openui-chart-axis' }, String(tick)),
    ])
  })

  const seriesNodes = series.map((s, sIdx) => {
    const coords = s.values.map((val, i) => ({
      x: padLeft + i * stepX,
      y: padTop + plotH - ((val - minVal) / span) * plotH,
      val,
      label: labels[i] ?? `#${i + 1}`,
    }))
    const points = coords.map(pt => `${pt.x},${pt.y}`).join(' ')
    return h('g', { key: `line-${sIdx}` }, [
      h('polyline', { fill: 'none', stroke: s.color, 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', points }),
      ...coords.map((pt, i) =>
        h('circle', { key: `pt-${i}`, cx: pt.x, cy: pt.y, r: 4, fill: s.color, class: 'openui-chart-point' }, [
          h('title', `${pt.label} · ${s.name}: ${pt.val}${unit ? ` ${unit}` : ''}`),
        ]),
      ),
    ])
  })

  const xLabels = Array.from({ length: count }, (_, i) => {
    const label = labels[i] ?? `#${i + 1}`
    return h('text', {
      key: `xlbl-${i}`,
      x: padLeft + i * stepX,
      y: height - 14,
      'text-anchor': 'middle',
      class: 'openui-chart-axis',
    }, label.length > 10 ? `${label.slice(0, 9)}…` : label)
  })

  return h('div', { class: 'openui-chart-card', 'data-openui-path': path }, [
    title ? h('div', { class: 'openui-chart-header' }, [h('h4', title), unit ? h('span', { class: 'openui-chart-unit' }, unit) : null]) : null,
    h('div', { class: 'openui-chart-scroll' }, [
      h('svg', { viewBox: `0 0 ${width} ${height}`, class: 'openui-chart-svg', role: 'img', 'aria-label': title || '折線圖' }, [
        ...gridLines,
        ...seriesNodes,
        ...xLabels,
      ]),
    ]),
    series.length > 0
      ? h('div', { class: 'openui-chart-legend' }, series.map(s =>
        h('span', { class: 'openui-legend-item', key: s.name }, [
          h('i', { style: { background: s.color } }),
          s.name,
        ]),
      ))
      : null,
  ])
}

function renderPieChart(el: OpenUIElement, path: string): VNode {
  const title = toText(el.props.title)
  const unit = toText(el.props.unit)
  const labels = toArray(el.props.labels).map(v => toText(v))
  const values = toArray(el.props.values).map(v => Math.max(0, toNumber(v, 0)))
  const total = values.reduce((sum, v) => sum + v, 0)
  const radius = 58
  const circumference = 2 * Math.PI * radius
  let offset = 0

  const segments = values.map((val, idx) => {
    const ratio = total > 0 ? val / total : 0
    const dash = ratio * circumference
    const color = chartPalette[idx % chartPalette.length]
    const label = labels[idx] ?? `項目 ${idx + 1}`
    const pct = Math.round(ratio * 1000) / 10
    const segment = {
      label,
      val,
      pct,
      color,
      node: h('circle', {
        key: `slice-${idx}`,
        cx: 80,
        cy: 80,
        r: radius,
        fill: 'none',
        stroke: color,
        'stroke-width': 22,
        'stroke-dasharray': `${dash} ${circumference - dash}`,
        'stroke-dashoffset': -offset,
        transform: 'rotate(-90 80 80)',
      }, [h('title', `${label}: ${val}${unit ? ` ${unit}` : ''} (${pct}%)`)]),
    }
    offset += dash
    return segment
  })

  return h('div', { class: 'openui-chart-card', 'data-openui-path': path }, [
    title ? h('div', { class: 'openui-chart-header' }, [h('h4', title), unit ? h('span', { class: 'openui-chart-unit' }, unit) : null]) : null,
    h('div', { class: 'openui-pie-layout' }, [
      h('svg', { viewBox: '0 0 160 160', class: 'openui-pie-svg', role: 'img', 'aria-label': title || '比例圖' }, [
        h('circle', { cx: 80, cy: 80, r: radius, fill: 'none', class: 'openui-pie-track', 'stroke-width': 22 }),
        ...segments.map(s => s.node),
        h('text', { x: 80, y: 78, 'text-anchor': 'middle', class: 'openui-pie-total' }, String(Math.round(total * 10) / 10)),
        h('text', { x: 80, y: 94, 'text-anchor': 'middle', class: 'openui-pie-sub' }, unit || '總計'),
      ]),
      h('ul', { class: 'openui-pie-legend' }, segments.map((s, idx) =>
        h('li', { key: `leg-${idx}` }, [
          h('i', { style: { background: s.color } }),
          h('span', { class: 'openui-pie-label' }, s.label),
          h('strong', `${s.val}${unit ? ` ${unit}` : ''} (${s.pct}%)`),
        ]),
      )),
    ]),
  ])
}

function renderTable(el: OpenUIElement, path: string): VNode {
  const title = toText(el.props.title)
  const columns = toArray(el.props.columns).map(c => toText(c))
  const rawRows = toArray(el.props.rows).map(row => toArray(row).map(cell => resolveValue(cell)))
  const searchable = el.props.searchable !== undefined ? toBoolean(el.props.searchable, true) : rawRows.length > 4
  const query = (tableQueries[path] ?? '').trim().toLowerCase()
  const sort = tableSorts[path]

  let filtered = rawRows
  if (query) {
    filtered = filtered.filter(row => row.some(cell => toText(cell).toLowerCase().includes(query)))
  }
  if (sort && sort.column >= 0 && sort.column < columns.length) {
    const col = sort.column
    const factor = sort.asc ? 1 : -1
    filtered = [...filtered].sort((a, b) => {
      const av = a[col]
      const bv = b[col]
      const an = Number(av)
      const bn = Number(bv)
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor
      if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * factor
      return toText(av).localeCompare(toText(bv), 'zh-Hant') * factor
    })
  }

  function toggleSort(columnIndex: number) {
    const current = tableSorts[path]
    if (current && current.column === columnIndex) {
      tableSorts[path] = { column: columnIndex, asc: !current.asc }
    } else {
      tableSorts[path] = { column: columnIndex, asc: true }
    }
  }

  return h('div', { class: 'openui-table-card', 'data-openui-path': path }, [
    title || searchable
      ? h('div', { class: 'openui-table-toolbar' }, [
        title ? h('h4', title) : h('span'),
        searchable
          ? h('input', {
            type: 'search',
            class: 'openui-table-search',
            placeholder: '篩選資料…',
            'aria-label': '篩選表格資料',
            value: tableQueries[path] ?? '',
            onInput: (event: Event) => {
              tableQueries[path] = (event.target as HTMLInputElement).value
            },
          })
          : null,
      ])
      : null,
    h('div', { class: 'openui-table-scroll' }, [
      h('table', { class: 'openui-table' }, [
        columns.length
          ? h('thead', [
            h('tr', columns.map((col, idx) =>
              h('th', { key: `th-${idx}` }, [
                h('button', {
                  type: 'button',
                  class: 'openui-table-sort',
                  onClick: () => toggleSort(idx),
                }, [
                  col,
                  sort?.column === idx ? h('span', { class: 'openui-sort-indicator' }, sort.asc ? ' ▲' : ' ▼') : null,
                ]),
              ]),
            )),
          ])
          : null,
        h('tbody', filtered.length
          ? filtered.map((row, rIdx) =>
            h('tr', { key: `tr-${rIdx}` }, row.map((cell, cIdx) => h('td', { key: `td-${cIdx}` }, toText(cell)))),
          )
          : [h('tr', [h('td', { colspan: Math.max(1, columns.length), class: 'openui-table-empty' }, '沒有符合的資料')])]),
      ]),
    ]),
  ])
}

function renderNode(value: OpenUIValue | undefined, path: string): VNodeChild {
  const resolved = resolveValue(value)
  if (resolved === null || resolved === undefined) return null
  if (typeof resolved === 'string' || typeof resolved === 'number' || typeof resolved === 'boolean') {
    return String(resolved)
  }
  if (Array.isArray(resolved)) {
    return resolved.map((item, idx) => renderNode(item, `${path}.${idx}`))
  }
  if (!isOpenUIElement(resolved)) {
    return null
  }
  return renderElement(resolved, path)
}

function renderElement(el: OpenUIElement, path: string): VNode {
  const p = el.props
  switch (el.type) {
    case 'Card': {
      const title = toText(p.title)
      const subtitle = toText(p.subtitle)
      return h('section', { class: 'openui-card' }, [
        title || subtitle
          ? h('header', { class: 'openui-header' }, [
            title ? h('h3', { class: 'openui-title' }, title) : null,
            subtitle ? h('p', { class: 'openui-subtitle' }, subtitle) : null,
          ])
          : null,
        ...renderChildren(p.children, `${path}.c`),
      ])
    }

    case 'Stack': {
      const direction = toText(p.direction) === 'horizontal' ? 'horizontal' : 'vertical'
      const gap = ['sm', 'md', 'lg'].includes(toText(p.gap)) ? toText(p.gap) : 'md'
      return h('div', { class: ['openui-stack', `openui-stack-${direction}`, `openui-gap-${gap}`] }, renderChildren(p.children, `${path}.s`))
    }

    case 'Grid': {
      const cols = Math.min(4, Math.max(1, Math.round(toNumber(p.columns, 2))))
      return h('div', { class: 'openui-grid', style: { '--openui-cols': String(cols) } as Record<string, string> }, renderChildren(p.children, `${path}.g`))
    }

    case 'Header': {
      const title = toText(p.title)
      const subtitle = toText(p.subtitle)
      const badge = toText(p.badge)
      return h('header', { class: 'openui-header' }, [
        h('div', { class: 'openui-header-row' }, [
          h('h3', { class: 'openui-title' }, title),
          badge ? h('span', { class: 'openui-tag openui-tag-accent' }, badge) : null,
        ]),
        subtitle ? h('p', { class: 'openui-subtitle' }, subtitle) : null,
      ])
    }

    case 'SectionBlock': {
      const title = toText(p.title)
      const description = toText(p.description)
      return h('section', { class: 'openui-section' }, [
        title ? h('h4', { class: 'openui-section-title' }, title) : null,
        description ? h('p', { class: 'openui-subtitle' }, description) : null,
        h('div', { class: 'openui-stack openui-stack-vertical openui-gap-sm' }, renderChildren(p.children, `${path}.sec`)),
      ])
    }

    case 'Separator': {
      const label = toText(p.label)
      return h('div', { class: 'openui-separator', role: 'separator' }, label ? [h('span', label)] : [])
    }

    case 'Tabs': {
      const items = toArray(p.items).filter(isOpenUIElement)
      const defaultIndex = Math.min(Math.max(0, Math.round(toNumber(p.defaultIndex, 0))), Math.max(0, items.length - 1))
      const currentIdx = path in activeTabs ? activeTabs[path] : defaultIndex
      const activeItem = items[currentIdx] ?? items[0]
      return h('div', { class: 'openui-tabs' }, [
        h('div', { class: 'openui-tab-list', role: 'tablist' }, items.map((tab, idx) =>
          h('button', {
            key: `tab-${idx}`,
            type: 'button',
            role: 'tab',
            class: 'openui-tab-btn',
            'aria-selected': idx === currentIdx,
            onClick: () => {
              activeTabs[path] = idx
            },
          }, toText(tab.props.label) || `分頁 ${idx + 1}`),
        )),
        activeItem
          ? h('div', { class: 'openui-tab-panel', role: 'tabpanel' }, renderChildren(activeItem.props.content ?? activeItem.props.children, `${path}.tab.${currentIdx}`))
          : null,
      ])
    }

    case 'Tab': {
      return h('div', { class: 'openui-tab-panel' }, renderChildren(p.content ?? p.children, `${path}.tab`))
    }

    case 'Accordion': {
      const items = toArray(p.items).filter(isOpenUIElement)
      return h('div', { class: 'openui-accordion' }, items.map((item, idx) => {
        const key = `${path}.acc.${idx}`
        const isOpen = key in openAccordions ? openAccordions[key] : toBoolean(item.props.defaultOpen, idx === 0)
        const content = item.props.content ?? item.props.children
        return h('div', { class: ['openui-accordion-item', { 'is-open': isOpen }], key }, [
          h('button', {
            type: 'button',
            class: 'openui-accordion-trigger',
            'aria-expanded': isOpen,
            onClick: () => {
              openAccordions[key] = !isOpen
            },
          }, [
            h('span', toText(item.props.title) || `項目 ${idx + 1}`),
            h('span', { class: 'openui-accordion-chevron', 'aria-hidden': 'true' }, isOpen ? '−' : '+'),
          ]),
          isOpen
            ? h('div', { class: 'openui-accordion-body' },
              typeof resolveValue(content) === 'string'
                ? [renderMarkdownHtml(toText(content))]
                : renderChildren(content, `${key}.body`),
            )
            : null,
        ])
      }))
    }

    case 'AccordionItem': {
      const key = `${path}.item`
      const isOpen = key in openAccordions ? openAccordions[key] : toBoolean(p.defaultOpen, false)
      return h('div', { class: ['openui-accordion-item', { 'is-open': isOpen }] }, [
        h('button', {
          type: 'button',
          class: 'openui-accordion-trigger',
          'aria-expanded': isOpen,
          onClick: () => {
            openAccordions[key] = !isOpen
          },
        }, [h('span', toText(p.title)), h('span', { class: 'openui-accordion-chevron' }, isOpen ? '−' : '+')]),
        isOpen ? h('div', { class: 'openui-accordion-body' }, renderChildren(p.content ?? p.children, `${key}.body`)) : null,
      ])
    }

    case 'Text': {
      const content = toText(p.content)
      const variant = ['body', 'muted', 'lead', 'small'].includes(toText(p.variant)) ? toText(p.variant) : 'body'
      return h('div', { class: ['openui-text', `openui-text-${variant}`] }, [renderMarkdownHtml(content)])
    }

    case 'Callout': {
      const title = toText(p.title)
      const content = toText(p.content)
      const variant = ['info', 'success', 'warning', 'danger'].includes(toText(p.variant)) ? toText(p.variant) : 'info'
      return h('div', { class: ['openui-callout', `openui-callout-${variant}`], role: 'note' }, [
        title ? h('strong', { class: 'openui-callout-title' }, title) : null,
        content ? renderMarkdownHtml(content) : null,
      ])
    }

    case 'Tag': {
      const label = toText(p.label)
      const variant = ['default', 'accent', 'success', 'warning', 'danger', 'info'].includes(toText(p.variant)) ? toText(p.variant) : 'default'
      return h('span', { class: ['openui-tag', `openui-tag-${variant}`] }, label)
    }

    case 'TagBlock': {
      const tags = toArray(p.tags)
      return h('div', { class: 'openui-tag-block' }, tags.map((tag, idx) =>
        isOpenUIElement(tag)
          ? renderElement(tag, `${path}.tag.${idx}`)
          : h('span', { class: 'openui-tag openui-tag-default', key: `tag-${idx}` }, toText(tag)),
      ))
    }

    case 'CodeBlock': {
      const code = toText(p.code)
      const language = toText(p.language)
      const title = toText(p.title)
      const copied = Boolean(copiedBlocks[path])
      return h('div', { class: 'openui-code-block' }, [
        h('div', { class: 'openui-code-bar' }, [
          h('span', title || language || '程式碼'),
          h('button', {
            type: 'button',
            class: 'openui-code-copy',
            onClick: () => copyCode(path, code),
          }, copied ? '已複製' : '複製'),
        ]),
        h('pre', [h('code', code)]),
      ])
    }

    case 'ListBlock': {
      const title = toText(p.title)
      const ordered = toBoolean(p.ordered, false)
      const checkable = toBoolean(p.checkable, false)
      const items = toArray(p.items)
      const listTag = ordered && !checkable ? 'ol' : 'ul'
      return h('div', { class: 'openui-list-block' }, [
        title ? h('h4', { class: 'openui-section-title' }, title) : null,
        h(listTag, { class: ['openui-list', { 'openui-list-checkable': checkable }] }, items.map((item, idx) => {
          const itemKey = `${path}.li.${idx}`
          if (isOpenUIElement(item)) {
            const itemTitle = toText(item.props.title)
            const desc = toText(item.props.description)
            const badge = toText(item.props.badge)
            const isChecked = itemKey in checkedListItems ? checkedListItems[itemKey] : toBoolean(item.props.checked, false)
            return h('li', { key: itemKey, class: { 'is-checked': checkable && isChecked } }, [
              checkable
                ? h('input', {
                  type: 'checkbox',
                  checked: isChecked,
                  onChange: (event: Event) => {
                    checkedListItems[itemKey] = (event.target as HTMLInputElement).checked
                  },
                })
                : null,
              h('div', { class: 'openui-list-copy' }, [
                h('div', { class: 'openui-list-row' }, [
                  h('strong', itemTitle),
                  badge ? h('span', { class: 'openui-tag openui-tag-default' }, badge) : null,
                ]),
                desc ? h('p', desc) : null,
              ]),
            ])
          }
          const text = toText(item)
          const isChecked = Boolean(checkedListItems[itemKey])
          return h('li', { key: itemKey, class: { 'is-checked': checkable && isChecked } }, [
            checkable
              ? h('input', {
                type: 'checkbox',
                checked: isChecked,
                onChange: (event: Event) => {
                  checkedListItems[itemKey] = (event.target as HTMLInputElement).checked
                },
              })
              : null,
            h('span', text),
          ])
        })),
      ])
    }

    case 'ListItem': {
      return h('div', { class: 'openui-list-copy' }, [
        h('strong', toText(p.title)),
        p.description ? h('p', toText(p.description)) : null,
      ])
    }

    case 'Steps': {
      const items = toArray(p.items).filter(isOpenUIElement)
      return h('ol', { class: 'openui-steps' }, items.map((step, idx) => {
        const status = ['done', 'active', 'pending'].includes(toText(step.props.status)) ? toText(step.props.status) : 'pending'
        return h('li', { key: `step-${idx}`, class: ['openui-step', `openui-step-${status}`] }, [
          h('span', { class: 'openui-step-index' }, status === 'done' ? '✓' : String(idx + 1)),
          h('div', { class: 'openui-step-body' }, [
            h('strong', toText(step.props.title)),
            step.props.description ? h('p', toText(step.props.description)) : null,
          ]),
        ])
      }))
    }

    case 'Step': {
      return h('div', { class: 'openui-step-body' }, [
        h('strong', toText(p.title)),
        p.description ? h('p', toText(p.description)) : null,
      ])
    }

    case 'Progress': {
      const label = toText(p.label)
      const val = toNumber(p.value, 0)
      const max = Math.max(1, toNumber(p.max, 100))
      const pct = Math.min(100, Math.max(0, Math.round((val / max) * 100)))
      const note = toText(p.note)
      return h('div', { class: 'openui-progress' }, [
        h('div', { class: 'openui-progress-head' }, [
          h('span', label),
          h('strong', note || `${pct}%`),
        ]),
        h('div', { class: 'openui-progress-track', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, [
          h('div', { class: 'openui-progress-fill', style: { width: `${pct}%` } }),
        ]),
      ])
    }

    case 'Metric': {
      const label = toText(p.label)
      const value = toText(p.value)
      const delta = toText(p.delta)
      const trend = ['up', 'down', 'neutral'].includes(toText(p.trend)) ? toText(p.trend) : 'neutral'
      return h('div', { class: 'openui-metric' }, [
        h('span', { class: 'openui-metric-label' }, label),
        h('strong', { class: 'openui-metric-value' }, value),
        delta ? h('span', { class: ['openui-metric-delta', `openui-trend-${trend}`] }, delta) : null,
      ])
    }

    case 'MetricGrid': {
      const items = toArray(p.items)
      const cols = Math.min(4, Math.max(1, Math.round(toNumber(p.columns, Math.min(3, Math.max(1, items.length))))))
      return h('div', { class: 'openui-grid', style: { '--openui-cols': String(cols) } as Record<string, string> }, renderChildren(p.items, `${path}.mg`))
    }

    case 'Table':
      return renderTable(el, path)

    case 'BarChart':
      return renderBarChart(el, path)

    case 'LineChart':
      return renderLineChart(el, path)

    case 'PieChart':
      return renderPieChart(el, path)

    case 'Form': {
      const title = toText(p.title)
      const submitLabel = toText(p.submitLabel) || '送出'
      const promptPrefix = toText(p.promptPrefix) || (title ? `以下是我填寫的「${title}」表單：` : '以下是我填寫的表單資料：')
      const fieldNames = new Set<string>()
      collectFieldNames(p.children ?? [], fieldNames)

      const onSubmit = (event: Event) => {
        event.preventDefault()
        const lines: string[] = [promptPrefix]
        const keys = fieldNames.size > 0 ? Array.from(fieldNames) : Array.from(fieldRegistry.keys())
        for (const name of keys) {
          const meta = fieldRegistry.get(name)
          if (!meta) continue
          const rawValue = meta.binding
            ? (meta.binding in state ? state[meta.binding] : meta.fallback)
            : (name in localFields ? localFields[name] : meta.fallback)
          const formatted = typeof rawValue === 'boolean' ? (rawValue ? '是' : '否') : String(rawValue ?? '')
          lines.push(`- ${meta.label || name}：${formatted || '（未填寫）'}`)
        }
        submittedForms[path] = true
        emit('action', lines.join('\n'))
      }

      return h('form', { class: 'openui-form', onSubmit }, [
        title ? h('h4', { class: 'openui-section-title' }, title) : null,
        h('div', { class: 'openui-form-fields' }, renderChildren(p.children, `${path}.f`)),
        h('div', { class: 'openui-form-actions' }, [
          h('button', { type: 'submit', class: 'openui-btn openui-btn-primary' }, submitLabel),
          submittedForms[path] ? h('span', { class: 'openui-form-sent' }, '已送出給 MORU') : null,
        ]),
      ])
    }

    case 'Input': {
      const name = toText(p.name) || path
      const label = toText(p.label) || name
      const placeholder = toText(p.placeholder)
      const type = ['text', 'number', 'email', 'date'].includes(toText(p.type)) ? toText(p.type) : 'text'
      const current = readFieldValue(name, label, p.binding, '')
      return h('label', { class: 'openui-field' }, [
        h('span', { class: 'openui-field-label' }, label),
        h('input', {
          type,
          name,
          class: 'openui-input',
          placeholder,
          value: String(current),
          onInput: (event: Event) => {
            const raw = (event.target as HTMLInputElement).value
            writeFieldValue(name, label, p.binding, type === 'number' && raw !== '' ? Number(raw) : raw)
          },
        }),
      ])
    }

    case 'TextArea': {
      const name = toText(p.name) || path
      const label = toText(p.label) || name
      const placeholder = toText(p.placeholder)
      const current = readFieldValue(name, label, p.binding, '')
      return h('label', { class: 'openui-field' }, [
        h('span', { class: 'openui-field-label' }, label),
        h('textarea', {
          name,
          rows: 3,
          class: 'openui-textarea',
          placeholder,
          value: String(current),
          onInput: (event: Event) => {
            writeFieldValue(name, label, p.binding, (event.target as HTMLTextAreaElement).value)
          },
        }),
      ])
    }

    case 'Select': {
      const name = toText(p.name) || path
      const label = toText(p.label) || name
      const options = toArray(p.options).map(opt => toText(opt)).filter(Boolean)
      const current = readFieldValue(name, label, p.binding, options[0] ?? '')
      return h('label', { class: 'openui-field' }, [
        h('span', { class: 'openui-field-label' }, label),
        h('select', {
          name,
          class: 'openui-select',
          value: String(current),
          onChange: (event: Event) => {
            writeFieldValue(name, label, p.binding, (event.target as HTMLSelectElement).value)
          },
        }, options.map(opt => h('option', { key: opt, value: opt }, opt))),
      ])
    }

    case 'CheckBox': {
      const name = toText(p.name) || path
      const label = toText(p.label) || name
      const current = Boolean(readFieldValue(name, label, p.binding, false))
      return h('label', { class: 'openui-checkbox' }, [
        h('input', {
          type: 'checkbox',
          name,
          checked: current,
          onChange: (event: Event) => {
            writeFieldValue(name, label, p.binding, (event.target as HTMLInputElement).checked)
          },
        }),
        h('span', label),
      ])
    }

    case 'Slider': {
      const name = toText(p.name) || path
      const label = toText(p.label) || name
      const min = toNumber(p.min, 0)
      const max = toNumber(p.max, 100)
      const step = Math.max(0.01, toNumber(p.step, 1))
      const current = toNumber(readFieldValue(name, label, p.binding, min), min)
      return h('label', { class: 'openui-field' }, [
        h('span', { class: 'openui-field-label openui-slider-head' }, [
          h('span', label),
          h('strong', String(current)),
        ]),
        h('input', {
          type: 'range',
          name,
          class: 'openui-slider',
          min,
          max,
          step,
          value: current,
          onInput: (event: Event) => {
            writeFieldValue(name, label, p.binding, Number((event.target as HTMLInputElement).value))
          },
        }),
      ])
    }

    case 'Button': {
      const label = toText(p.label) || '操作'
      const variant = ['primary', 'secondary', 'ghost'].includes(toText(p.variant)) ? toText(p.variant) : 'secondary'
      return h('button', {
        type: 'button',
        class: ['openui-btn', `openui-btn-${variant}`],
        onClick: () => runAction(p.action, label),
      }, label)
    }

    case 'Buttons': {
      return h('div', { class: 'openui-buttons' }, renderChildren(p.items, `${path}.btns`))
    }

    case 'FollowUpBlock': {
      const title = toText(p.title)
      const items = toArray(p.items)
      return h('div', { class: 'openui-followups' }, [
        title ? h('p', { class: 'openui-followups-title' }, title) : null,
        h('div', { class: 'openui-followups-list' }, items.map((item, idx) => {
          if (item && typeof item === 'object' && !Array.isArray(item) && !('__openui' in item)) {
            const record = item as Record<string, OpenUIValue>
            const label = toText(record.label ?? record.title)
            const description = toText(record.description)
            const prompt = toText(record.prompt) || label
            return h('button', {
              key: `fu-${idx}`,
              type: 'button',
              class: description ? 'openui-option-card' : 'openui-chip',
              onClick: () => {
                if (prompt) emit('action', prompt)
              },
            }, description ? [h('strong', label), h('small', description)] : label)
          }
          const text = toText(item)
          return h('button', {
            key: `fu-${idx}`,
            type: 'button',
            class: 'openui-chip',
            onClick: () => {
              if (text) emit('action', text)
            },
          }, text)
        })),
      ])
    }

    default: {
      // Graceful rendering for any custom/unlisted component names
      const fallbackChildren = Object.entries(p)
        .filter(([, val]) => val !== null && val !== undefined)
        .map(([key, val]) => renderNode(val, `${path}.${key}`))
      return h('div', { class: 'openui-fallback-node' }, fallbackChildren)
    }
  }
}

const OpenUITree = defineComponent({
  name: 'OpenUITree',
  setup() {
    return () => {
      const root = parsed.value.root
      if (!root) {
        return h('div', { class: 'openui-code-block' }, [
          h('div', { class: 'openui-code-bar' }, [h('span', 'OpenUI')]),
          h('pre', [h('code', props.source)]),
        ])
      }
      return h('div', { class: 'openui-surface' }, [renderElement(root, 'root')])
    }
  },
})
</script>

<template>
  <OpenUITree />
</template>
