import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

test('OpenUI Lang splits mixed markdown, parses components, state, and actions', async t => {
  const vite = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, ws: false, hmr: false },
  })
  t.after(async () => { await vite.close() })

  const {
    generateOpenUISystemPrompt,
    looksLikeRawOpenUI,
    parseOpenUI,
    splitOpenUISegments,
  } = await vite.ssrLoadModule('/shared/openui.ts')

  const prompt = generateOpenUISystemPrompt()
  assert.match(prompt, /thesysdev\/openui/)
  assert.match(prompt, /BarChart/)
  assert.match(prompt, /FollowUpBlock/)

  const mixed = [
    '以下是本季度的視覺化整理：',
    '',
    '```openui',
    '$filter = "all"',
    'root = Card([header, metrics, chart, btn])',
    'header = Header("季度總覽", "2026 Q4", "即時")',
    'metrics = MetricGrid([m1, m2], 2)',
    'm1 = Metric("營收", "NT$ 120 萬", "+15%", "up")',
    'm2 = Metric("用戶", 4200, "+8%", "up")',
    'chart = BarChart(labels, [series], title="月營收", unit="萬元")',
    'labels = ["10月", "11月", "12月"]',
    'series = Series("營收", [35, 40, 45])',
    'btn = Button("深入分析", "primary", @ToAssistant("分析 " + $filter))',
    '```',
    '',
    '需要更多細節請告訴我。',
  ].join('\n')

  const segments = splitOpenUISegments(mixed)
  assert.equal(segments.length, 3)
  assert.equal(segments[0].kind, 'markdown')
  assert.equal(segments[1].kind, 'openui')
  assert.equal(segments[2].kind, 'markdown')

  const parsed = parseOpenUI(segments[1].content)
  assert.equal(parsed.errors.length, 0)
  assert.equal(parsed.state.$filter, 'all')
  assert.equal(parsed.root?.type, 'Card')
  assert.equal(Array.isArray(parsed.root?.props.children), true)
  const children = parsed.root.props.children
  assert.equal(children[0].type, 'Header')
  assert.equal(children[0].props.title, '季度總覽')
  assert.equal(children[2].type, 'BarChart')
  assert.equal(children[2].props.unit, '萬元')
  assert.equal(children[3].props.action.kind, 'toAssistant')

  const raw = 'root = Stack([h])\nh = Header("Raw OpenUI")'
  assert.equal(looksLikeRawOpenUI(raw), true)
  assert.deepEqual(splitOpenUISegments(raw), [{ kind: 'openui', content: raw }])
})
