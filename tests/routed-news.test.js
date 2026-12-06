const assert = require('node:assert/strict')
const test = require('node:test')

const {
  ROUTED_NEWS_PUBLIC_PATH,
  assertRoutedNewsFeed,
  compileRoutedNewsFeed,
  escapeHtml,
  mergeUpdates,
  selectLeadUpdate,
} = require('../scripts/routed-news')
const { findGeneratedOutputChanges } = require('../scripts/verify-generated-output')

const now = new Date('2026-07-26T12:00:00.000Z')
const routedFeed = {
  generated: '2026-07-25T17:47:29.137Z',
  site: 'Stack Scout',
  article_count: 2,
  articles: [
    {
      title: 'Older SDK release',
      url: 'https://github.com/example/tool/releases/tag/v1.0.0',
      source: 'GitHub Releases Â· Example Tool',
      tags: ['developer_tool'],
      matching_tags: ['tool_update'],
      date: '2026-07-24T19:57:10.000Z',
      summary: '<p>A useful <strong>release</strong>.</p>',
    },
    {
      title: 'Newest API update',
      url: 'https://example.com/newest',
      source: 'Example',
      tags: ['api_update'],
      matching_tags: ['tool_update'],
      date: '2026-07-25T01:56:18.000Z',
      summary: "<script>alert('no')</script><p>Fresh public detail.</p>",
    },
  ],
}

test('long public summaries stop on a word boundary', () => {
  const { truncate } = require('../scripts/routed-news')
  const summary = `${'alpha '.repeat(90)}omega`
  const clipped = truncate(summary, 40)

  assert.match(clipped, /^alpha( alpha)*…$/)
  assert.ok(clipped.length <= 40)
  assert.equal(truncate('short note', 40), 'short note')
  assert.match(truncate('Supercalifragilisticexpialidocious', 12), /^Supercalifr…$/)
})

test('routed feed compiles public-safe updates with exact provenance', () => {
  const compiled = compileRoutedNewsFeed(routedFeed, { now })

  assert.equal(compiled.provenance.consumerPath, ROUTED_NEWS_PUBLIC_PATH)
  assert.equal(compiled.provenance.generatedAt, '2026-07-25T17:47:29.137Z')
  assert.equal(compiled.provenance.newestItemAt, '2026-07-25T01:56:18.000Z')
  assert.equal(compiled.provenance.consumedItems, 2)
  assert.equal(compiled.updates[0].title, 'Newest API update')
  assert.equal(compiled.updates[0].summary, 'Fresh public detail.')
  assert.equal(compiled.updates[1].sourceLabel, 'GitHub Releases · Example Tool')
  assert.equal(compiled.updates[1].projectName, 'Example Tool')
})

test('publisher releases can lead even if newer coverage links to the same project', () => {
  const release = {
    ...routedFeed.articles[0], title: 'v2.1.0', summary: 'Changes since v2.0.0',
  }
  const aggregator = {
    ...routedFeed.articles[1], url: 'https://github.com/example/tool/releases/tag/v2.2.0', source: 'Hacker News',
  }
  const repost = {
    ...aggregator, url: 'https://www.digg.com/ai/repost', source: 'Digg AI',
  }
  const itemList = [repost, aggregator, release]
  const results = compileRoutedNewsFeed({ ...routedFeed, articles: itemList, article_count: itemList.length }, { now })
  assert.equal(results.updates.length, 3)
  assert.equal(results.updates.at(-1).kind, 'release')
  assert.equal(selectLeadUpdate(results.updates)?.sourceUrl, release.url)
  assert.equal(selectLeadUpdate(results.updates.slice(0, 2)), undefined)

  const sameRelease = { ...aggregator, url: release.url }
  const deduped = compileRoutedNewsFeed({ ...routedFeed, articles: [sameRelease, release] }, { now })
  assert.equal(deduped.updates.length, 1)
  assert.equal(deduped.updates[0].sourceLabel, 'GitHub Releases · Example Tool')
})

test('emergency age override widens only when it is a positive number', () => {
  const staleFeed = { ...routedFeed, generated: '2026-07-20T00:00:00.000Z' }
  const file = require('node:path').join(__dirname, '../scripts/routed-news.js')
  const withOverride = value => {
    const module = { exports: {} }
    require('node:vm').runInNewContext(require('node:fs').readFileSync(file, 'utf8'), {
      module, exports: module.exports, require: require('node:module').createRequire(file), URL,
      process: { env: { STACKSCOUT_ROUTED_FEED_MAX_AGE_DAYS: value } },
    }, { filename: file })
    return module.exports.assertRoutedNewsFeed
  }
  assert.doesNotThrow(() => withOverride('14')(staleFeed, { now }))
  assert.throws(() => withOverride('0')(staleFeed, { now }), /maximum is 3/)
  assert.throws(() => withOverride('60')(staleFeed, { now, maxAgeDays: 3 }), /maximum is 3/)
})

test('verification accepts a genuine Date from another VM realm', () => {
  const foreignClock = require('node:vm').runInNewContext('new Date("2026-07-26T12:00:00.000Z")')
  assert.equal(foreignClock instanceof Date, false, 'exercise the realm boundary')
  assert.doesNotThrow(() => assertRoutedNewsFeed(routedFeed, { now: foreignClock }))
})

test('verification rejects invalid and spoofed Date clocks without coercion', () => {
  const spoof = { [Symbol.toStringTag]: 'Date', toString: () => now.toISOString(), valueOf: () => now.getTime() }
  const invalidForeignClock = require('node:vm').runInNewContext('new Date(NaN)')
  for (const value of [null, false, 1234567, [], '', ' ', {}, spoof, Object.create(Date.prototype), invalidForeignClock]) {
    assert.throws(() => assertRoutedNewsFeed(routedFeed, { now: value }), /verification clock/)
  }
})

test('routed feed rejects stale generation and newest-item dates', () => {
  assert.throws(
    () => assertRoutedNewsFeed({ ...routedFeed, generated: '2026-07-20T00:00:00.000Z' }, { now }),
    /feed is 6\.5 days old/,
  )

  const staleArticles = {
    ...routedFeed,
    articles: routedFeed.articles.map((article) => ({ ...article, date: '2026-07-20T00:00:00.000Z' })),
  }
  assert.throws(
    () => assertRoutedNewsFeed(staleArticles, { now }),
    /newest article is 6\.5 days old/,
  )
})

test('routed feed rejects mismatched article counts', () => {
  assert.throws(
    () => assertRoutedNewsFeed({ ...routedFeed, article_count: 3 }, { now }),
    /article_count is 3; expected 2/,
  )
})

test('routed updates lead the wire and deduplicate static source URLs', () => {
  const compiled = compileRoutedNewsFeed(routedFeed, { now })
  const merged = mergeUpdates(
    [
      {
        id: 'static-duplicate',
        title: 'Stale duplicate',
        sourceUrl: routedFeed.articles[0].url,
        publishedAt: '2026-04-01',
      },
      {
        id: 'static-unique',
        title: 'Static unique',
        sourceUrl: 'https://example.com/static',
        publishedAt: '2026-04-02',
      },
    ],
    compiled.updates,
  )

  assert.equal(merged[0].title, 'Newest API update')
  assert.equal(merged.filter((item) => item.sourceUrl === routedFeed.articles[0].url).length, 1)
  assert.equal(merged.at(-1).title, 'Static unique')
})

test('same-day routed updates retain timestamps for newest-first sorting', () => {
  const sameDayFeed = {
    ...routedFeed,
    articles: [
      {
        ...routedFeed.articles[0],
        title: 'Older SDK release',
        url: 'https://example.com/older-same-day',
        date: '2026-07-24T19:57:10.000Z',
      },
      {
        ...routedFeed.articles[1],
        title: 'Newer API update',
        url: 'https://example.com/newer-same-day',
        date: '2026-07-24T23:22:12.000Z',
      },
    ],
  }

  const compiled = compileRoutedNewsFeed(sameDayFeed, { now })

  assert.deepEqual(
    compiled.updates.map((item) => item.title),
    ['Newer API update', 'Older SDK release'],
  )
  assert.equal(compiled.updates[0].publishedAt, '2026-07-24')
  assert.equal(compiled.updates[0].publishedAtIso, '2026-07-24T23:22:12.000Z')
})

test('rendered routed URL proof compares the HTML-escaped href', () => {
  const sourceUrl = 'https://example.com/release?a=1&b=2'
  const renderedHtml = `<a href="${escapeHtml(sourceUrl)}">Source</a>`

  assert.equal(renderedHtml.includes(`href="${escapeHtml(sourceUrl)}"`), true)
  assert.equal(renderedHtml.includes(`href="${sourceUrl}"`), false)
})

test('generated-output gate reports untracked public routes', () => {
  const status = [
    ' M index.html',
    '?? tools/new-tool/index.html',
    '?? .playwright-cli/session.json',
  ].join('\n')

  assert.deepEqual(findGeneratedOutputChanges(status), [
    ' M index.html',
    '?? tools/new-tool/index.html',
  ])
})

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { importRoutedFeed } = require('../scripts/import-routed-feed')

function makeFeedDirs(sourceFeed, targetFeed) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stackscout-import-'))
  const sourceDir = path.join(root, 'source')
  const targetDir = path.join(root, 'target')
  fs.mkdirSync(sourceDir)
  fs.mkdirSync(targetDir)
  fs.writeFileSync(path.join(sourceDir, 'news-feed-latest.json'), JSON.stringify(sourceFeed))
  fs.writeFileSync(path.join(sourceDir, 'news-feed-2026-07-25.json'), JSON.stringify(sourceFeed))
  fs.writeFileSync(path.join(sourceDir, 'digest-2026-07-25.md'), '# digest\n')
  if (targetFeed) {
    fs.writeFileSync(path.join(targetDir, 'news-feed-latest.json'), JSON.stringify(targetFeed))
  }
  return { sourceDir, targetDir }
}

test('routed feed import copies a newer router feed into data/', () => {
  const staleFeed = { ...routedFeed, generated: '2026-07-01T00:00:00.000Z' }
  const { sourceDir, targetDir } = makeFeedDirs(routedFeed, staleFeed)

  const result = importRoutedFeed({ sourceDir, targetDir, now })

  assert.equal(result.imported, true)
  assert.deepEqual(result.files, ['news-feed-latest.json', 'news-feed-2026-07-25.json', 'digest-2026-07-25.md'])
  const written = JSON.parse(fs.readFileSync(path.join(targetDir, 'news-feed-latest.json'), 'utf8'))
  assert.equal(written.generated, routedFeed.generated)
})

test('routed feed import never replaces a newer feed with an older one', () => {
  const newerFeed = { ...routedFeed, generated: '2026-07-26T00:00:00.000Z' }
  const { sourceDir, targetDir } = makeFeedDirs(routedFeed, newerFeed)

  const result = importRoutedFeed({ sourceDir, targetDir, now })

  assert.equal(result.imported, false)
  const kept = JSON.parse(fs.readFileSync(path.join(targetDir, 'news-feed-latest.json'), 'utf8'))
  assert.equal(kept.generated, newerFeed.generated)
})

test('routed feed import refuses a stale router feed', () => {
  const { sourceDir, targetDir } = makeFeedDirs(routedFeed, null)

  assert.throws(
    () => importRoutedFeed({ sourceDir, targetDir, now: new Date('2026-08-10T00:00:00.000Z') }),
    /days old/,
  )
  assert.equal(fs.existsSync(path.join(targetDir, 'news-feed-latest.json')), false)
})

test('routed acceptance rejects coerced timestamps', () => {
  for (const value of [null, undefined, '', ' ', 1234567, false, []]) {
    assert.throws(() => assertRoutedNewsFeed({ ...routedFeed, generated: value }, { now }), /generated timestamp/)
    assert.throws(() => assertRoutedNewsFeed({ ...routedFeed, articles: routedFeed.articles.map(a => ({ ...a, date: value })) }, { now }), /article 1 date/)
  }
})

test('malformed entities remain text and escaped markup cannot break an attribute', () => {
  const { cleanPublicText } = require('../scripts/routed-news')
  const input = 'Release &#x110000; &#999999999999999999999; &#xD800; &#12abc; &#x1F680; &amp;'
  assert.equal(cleanPublicText(input), 'Release &#x110000; &#999999999999999999999; &#xD800; &#12abc; \u{1F680} &')
  const rendered = escapeHtml(cleanPublicText('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'))
  assert.equal(rendered, '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;')
  assert.ok(!rendered.includes('<img'))
})

test('the Wire drops off-topic aggregator stories and keeps the newest near-duplicate', () => {
  const headlines = [
    'MI6 chief wants AI crisis hotlines with China',
    'AI agents went from company management to cocaine sales, @gaborhollbeck claims',
    'Gemini API quota-tier upgrades skip the wait',
    'Gemini API quota-tier upgrades skip the wait for developers',
    'Example releases an MCP server',
    'Example launches a command-line debugger',
  ]
  const articles = headlines.map((title, index) => ({
    title, url: `https://example.com/${index}`, source: 'Digg AI',
    date: `2026-07-25T0${index}:00:00Z`,
    tags: ['api_update', 'mcp', 'product_launch'],
  }))
  const compiled = compileRoutedNewsFeed({ ...routedFeed, article_count: articles.length, articles }, { now })
  assert.deepEqual(compiled.updates.map(({ title, kind }) => [title, kind]), [
    [headlines[5], 'tool launch'],
    [headlines[4], 'MCP update'],
    [headlines[3], 'API update'],
  ])
  assert.equal(compiled.provenance.consumedItems, 3)
})

test('an open-source software driver benchmark is a tool story without a release claim', () => {
  const title = 'Open-Source Rust Driver Beats Nvidia Official Driver in 1080 Ti Token Generation'
  const articles = [{ ...routedFeed.articles[0], title, url: 'https://example.com/rust-driver' }]
  const compiled = compileRoutedNewsFeed({ ...routedFeed, article_count: 1, articles }, { now })
  assert.equal(compiled.updates[0]?.kind, 'open-source tool')
})
