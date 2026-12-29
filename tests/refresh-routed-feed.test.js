const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const test = require('node:test')

const {
  applySiteFilter,
  parseHtml,
  parseRss,
  refreshRoutedFeed,
} = require('../scripts/refresh-routed-feed')

const stackscoutFilter = {
  name: 'Stack Scout',
  include_tags: ['product_launch', 'open_source'],
  exclude_tags: ['crypto'],
  min_importance_score: 0.35,
  max_articles_per_run: 15,
}

function pipeline(dir, sources) {
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'site-filters.json'), JSON.stringify({
    sites: { stackscout: stackscoutFilter },
  }))
  fs.writeFileSync(path.join(dir, 'config', 'sources.json'), JSON.stringify({ sources }))
}

test('rss entries keep the source tags and the site filter', () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Example</title>
    <item><title><![CDATA[Router launch]]></title><link>https://example.com/router</link><pubDate>Sun, 25 Oct 2026 21:31:16 +0000</pubDate><description>A real &amp; fetched summary.</description></item>
    </channel></rss>`
  const entries = parseRss(rss, { maxItems: 5 })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].title, 'Router launch')
  assert.equal(entries[0].summary, 'A real & fetched summary.')
  assert.equal(entries[0].date, '2026-10-25T21:31:16.000Z')

  const kept = applySiteFilter([{
    ...entries[0],
    source: 'Example',
    tags: ['product_launch'],
    importance: 0.35,
    category: 'industry-media',
  }, {
    title: 'Paper',
    url: 'https://example.com/paper',
    date: '2026-10-25T12:00:00.000Z',
    source: 'Lab',
    tags: ['research_paper'],
    importance: 0.35,
    summary: 'Paper',
    category: 'academic',
  }], stackscoutFilter, new Date('2026-10-26T00:00:00.000Z'))

  assert.deepEqual(kept.map((item) => item.url), ['https://example.com/router'])
  assert.deepEqual(kept[0].matching_tags, ['product_launch'])
})

test('html listings use dates that are on the page', () => {
  const html = `<!DOCTYPE html><html><body>
    <a href="https://arstechnica.com/ai/2026/10/openai-cloud/">OpenAI models reach Google Cloud</a>
    <time datetime="2026-10-23T16:19:55-04:00">10/23/2026</time>
    <a href="/news/donating-agent-skills-to-the-agentic-ai-foundation"><h3>Donating Agent Skills</h3></a>
    <time>Oct 22, 2026</time>
    <a href="https://www.digg.com/ai/bpr7gowe"><h3>T3 Code work list</h3></a>
    "clusterUrlId":"bpr7gowe","createdAt":"2026-10-25T20:01:22.038587+00:00"
    </body></html>`
  const dated = parseHtml(html, {
    url: 'https://www.anthropic.com/news',
    articleLinkPattern: 'https://(?:arstechnica\\.com/ai/2026/10/openai-cloud/|www\\.anthropic\\.com/news/donating-agent-skills-to-the-agentic-ai-foundation/?|www\\.digg\\.com/ai/bpr7gowe)/?$',
    maxItems: 5,
  })
  const byUrl = Object.fromEntries(dated.map((entry) => [entry.url, entry.date]))
  assert.equal(byUrl['https://arstechnica.com/ai/2026/10/openai-cloud/'], '2026-10-23T20:19:55.000Z')
  assert.equal(byUrl['https://www.anthropic.com/news/donating-agent-skills-to-the-agentic-ai-foundation'], '2026-10-22T00:00:00.000Z')
  assert.equal(byUrl['https://www.digg.com/ai/bpr7gowe'], '2026-10-25T20:01:22.038Z')
})

test('html summaries stop at the enclosing card', () => {
  const html = `<!DOCTYPE html><html><body>
    <article>
      <a href="https://example.com/first-story">First story headline</a>
      <time datetime="2026-10-25T12:00:00Z">Oct 25, 2026</time>
    </article>
    <article>
      <a href="https://example.com/second-story">Second story headline</a>
      <time datetime="2026-10-25T11:00:00Z">Oct 25, 2026</time>
      <p>Second card paragraph.</p>
    </article>
    <div class="post-card">
      <a href="https://example.com/own-card">Own card headline</a>
      <time datetime="2026-10-25T10:00:00Z">Oct 25, 2026</time>
      <div class="card-body"><p>Own card paragraph.</p></div>
    </div>
    <div class="post-card">
      <a href="https://example.com/next-card">Next card headline</a>
      <time datetime="2026-10-25T09:00:00Z">Oct 25, 2026</time>
      <p>Next card paragraph.</p>
    </div>
    <a href="https://example.com/bare-story">Bare story headline</a>
    <time datetime="2026-10-25T08:00:00Z">Oct 25, 2026</time>
    <article>
      <a href="https://example.com/wrapped-story">Wrapped story headline</a>
      <time datetime="2026-10-25T07:00:00Z">Oct 25, 2026</time>
      <p>Wrapped paragraph.</p>
    </article>
    <article>
      <a href="https://example.com/unclosed-story">Unclosed story headline</a>
      <time datetime="2026-10-25T06:00:00Z">Oct 25, 2026</time>
    <article>
      <a href="https://example.com/after-unclosed">After unclosed headline</a>
      <time datetime="2026-10-25T05:00:00Z">Oct 25, 2026</time>
      <p>After unclosed paragraph.</p>
    </article>
    <a href="https://example.com/loose-story">Loose story headline</a>
    <time datetime="2026-10-25T04:00:00Z">Oct 25, 2026</time>
    <p class="card-excerpt">Loose paragraph.</p>
    <ul>
      <li>
        <a href="https://example.com/first-item">First item headline</a>
        <time datetime="2026-10-25T03:00:00Z">Oct 25, 2026</time>
      </li>
      <li>
        <a href="https://example.com/second-item">Second item headline</a>
        <time datetime="2026-10-25T02:00:00Z">Oct 25, 2026</time>
        <p>Second item paragraph.</p>
      </li>
    </ul>
    </body></html>`
  const entries = parseHtml(html, {
    url: 'https://example.com/news',
    articleLinkPattern: '^https://example\\.com/',
    maxItems: 20,
  })
  const byUrl = Object.fromEntries(entries.map((entry) => [entry.url, entry.summary]))
  assert.equal(byUrl['https://example.com/first-story'], '')
  assert.equal(byUrl['https://example.com/second-story'], 'Second card paragraph.')
  assert.equal(byUrl['https://example.com/own-card'], 'Own card paragraph.')
  assert.equal(byUrl['https://example.com/next-card'], 'Next card paragraph.')
  assert.equal(byUrl['https://example.com/bare-story'], '')
  assert.equal(byUrl['https://example.com/wrapped-story'], 'Wrapped paragraph.')
  assert.equal(byUrl['https://example.com/unclosed-story'], '')
  assert.equal(byUrl['https://example.com/after-unclosed'], 'After unclosed paragraph.')
  assert.equal(byUrl['https://example.com/loose-story'], 'Loose paragraph.')
  assert.equal(byUrl['https://example.com/first-item'], '')
  assert.equal(byUrl['https://example.com/second-item'], 'Second item paragraph.')
})

test('a source that cannot be fetched fails by name and does not write', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-feed-'))
  const outputPath = path.join(dir, 'news-feed-latest.json')
  pipeline(dir, [{
    id: 'venturebeat-ai',
    name: 'VentureBeat AI',
    adapter: 'rss',
    url: 'https://venturebeat.com/category/ai/feed/',
    tags: ['product_launch'],
  }])

  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    retries: 1,
    fetchImpl: async () => ({ ok: false, status: 429, text: async () => 'nope' }),
  })

  assert.equal(result.wrote, false)
  assert.equal(result.feed, null)
  assert.match(result.failures[0], /^venturebeat-ai \(VentureBeat AI\) could not be fetched: HTTP 429$/)
  assert.equal(fs.existsSync(outputPath), false)
})

test('an empty feed document is a successful fetch and a matched item is written', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-feed-'))
  const outputPath = path.join(dir, 'news-feed-latest.json')
  pipeline(dir, [
    {
      id: 'arxiv-cs-ai',
      name: 'arXiv cs.AI',
      adapter: 'rss',
      url: 'https://export.arxiv.org/rss/cs.AI',
      tags: ['research_paper'],
    },
    {
      id: 'techcrunch-ai',
      name: 'TechCrunch AI',
      adapter: 'rss',
      url: 'https://techcrunch.com/category/artificial-intelligence/feed/',
      tags: ['product_launch'],
      categories: ['industry-media'],
    },
  ])
  const bodies = {
    'https://rss.arxiv.org/rss/cs.AI': '<rss version="2.0"><channel><title>cs.AI</title><item><title>Outside focus</title><link>https://arxiv.org/abs/1</link><pubDate>Sun, 25 Oct 2026 21:31:16 GMT</pubDate></item></channel></rss>',
    'https://techcrunch.com/category/artificial-intelligence/feed/': '<rss version="2.0"><channel><item><title>Grok clip</title><link>https://techcrunch.com/2026/10/25/grok/</link><pubDate>Sun, 25 Oct 2026 21:31:16 +0000</pubDate><description>Fetched from the feed.</description></item></channel></rss>',
  }
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-10-26T00:10:00.000Z'),
    retries: 1,
    fetchImpl: async (url) => ({ ok: true, status: 200, text: async () => bodies[url] }),
  })

  assert.deepEqual(result.failures, [])
  assert.equal(result.wrote, true)
  const feed = JSON.parse(fs.readFileSync(outputPath, 'utf8'))
  assert.equal(feed.site, 'Stack Scout')
  assert.equal(feed.generated, '2026-10-26T00:10:00.000Z')
  assert.equal(feed.article_count, 1)
  assert.equal(feed.articles[0].title, 'Grok clip')
  assert.equal(feed.articles[0].source, 'TechCrunch AI')
  assert.deepEqual(feed.articles[0].tags, ['product_launch'])
  assert.equal(feed.articles[0].summary, 'Fetched from the feed.')
})


test('html dates come from the enclosing card when the time is before the link', () => {
  const html = `<!DOCTYPE html><html><body>
    <article><time datetime="2026-10-25T12:00:00Z">Oct 25, 2026</time><a href="https://example.com/first-story-headline">First story headline</a></article>
    <article><time datetime="2026-10-24T12:00:00Z">Oct 24, 2026</time><a href="https://example.com/second-story-headline">Second story headline</a></article>
    <div class="card"><time datetime="2026-10-23T08:00:00Z"></time><a href="https://example.com/card-story-headline">Card story headline</a></div>
    <div class="card"><time datetime="2026-10-22T08:00:00Z"></time><a href="https://example.com/other-card-headline">Other card headline</a></div>
    </body></html>`
  const dated = parseHtml(html, {
    url: 'https://example.com/news',
    articleLinkPattern: 'https://example\\.com/(?:first-story-headline|second-story-headline|card-story-headline|other-card-headline)/?$',
    maxItems: 10,
  })
  const byUrl = Object.fromEntries(dated.map((entry) => [entry.url, entry.date]))
  assert.equal(byUrl['https://example.com/first-story-headline'], '2026-10-25T12:00:00.000Z')
  assert.equal(byUrl['https://example.com/second-story-headline'], '2026-10-24T12:00:00.000Z')
  assert.equal(byUrl['https://example.com/card-story-headline'], '2026-10-23T08:00:00.000Z')
  assert.equal(byUrl['https://example.com/other-card-headline'], '2026-10-22T08:00:00.000Z')
  assert.equal(dated.length, 4)
})

test('a thrown timeout uses the remaining retries', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-feed-'))
  const outputPath = path.join(dir, 'news-feed-latest.json')
  pipeline(dir, [{
    id: 'venturebeat-ai',
    name: 'VentureBeat AI',
    adapter: 'rss',
    url: 'https://venturebeat.com/category/ai/feed/',
    tags: ['product_launch'],
  }])
  let calls = 0
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-10-26T00:10:00.000Z'),
    retries: 3,
    fetchImpl: async () => {
      calls += 1
      if (calls === 1) throw new Error('The operation was aborted due to timeout')
      return { ok: true, status: 200, text: async () => '<rss version="2.0"><channel><item><title>Recovered entry</title><link>https://example.com/recovered</link><pubDate>Sun, 25 Oct 2026 21:31:16 GMT</pubDate></item></channel></rss>' }
    },
  })
  assert.ok(calls >= 2)
  assert.deepEqual(result.failures, [])
  assert.equal(result.wrote, true)
  const feed = JSON.parse(fs.readFileSync(outputPath, 'utf8'))
  assert.equal(feed.article_count, 1)
  assert.equal(feed.generated, '2026-10-26T00:10:00.000Z')
})

test('a non-retryable HTTP response fails immediately and names the source', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-feed-'))
  const outputPath = path.join(dir, 'news-feed-latest.json')
  pipeline(dir, [{
    id: 'venturebeat-ai',
    name: 'VentureBeat AI',
    adapter: 'rss',
    url: 'https://venturebeat.com/category/ai/feed/',
    tags: ['product_launch'],
  }])
  let calls = 0
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    retries: 3,
    fetchImpl: async () => {
      calls += 1
      return { ok: false, status: 404, text: async () => 'missing' }
    },
  })
  assert.equal(calls, 1)
  assert.equal(result.wrote, false)
  assert.equal(result.feed, null)
  assert.match(result.failures[0], /^venturebeat-ai \(VentureBeat AI\) could not be fetched: HTTP 404$/)
  assert.equal(fs.existsSync(outputPath), false)
})

test('the refresh workflow fetches the shared config and commits the built pages', () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, '..', '.github', 'workflows', 'refresh-routed-feed.yml'),
    'utf8',
  )
  assert.match(workflow, /cron: '15 5 \* \* \*'/)
  assert.match(workflow, /repository: koltregaskes\/ai-resource-hub/)
  assert.match(workflow, /shared\/website-tools\/pipelines\/news/)
  assert.match(workflow, /persist-credentials: false/)
  assert.match(workflow, /node scripts\/refresh-routed-feed\.js --pipeline/)
  assert.match(workflow, /npm run build:site/)
  assert.match(workflow, /git add -- data\//);
  assert.match(workflow, /index\.html/)
  assert.match(workflow, /updates\/index\.html/)
  assert.doesNotMatch(workflow, /git add -A|git add \./)
  assert.match(workflow, /gh workflow run deploy-pages.yml --ref main/);
  assert.match(workflow, /actions: write/);
  assert.doesNotMatch(workflow, /upload-pages-artifact|deploy-pages@/);
  assert.doesNotMatch(workflow, /secrets\.[A-Z0-9_]*(?:PAT|TOKEN)/)
})

test('one unavailable source preserves the healthy majority and reports the failure', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  pipeline(dir, ['healthy-one', 'healthy-two', 'offline'].map(id => ({id, name:id, adapter:'rss', url:'https://example.com/'+id, tags:['open_source']})));
  const result = await refreshRoutedFeed({pipelineDir:dir, outputPath, retries:1, fetchImpl:async url => ({ok:!url.endsWith('offline'), status:url.endsWith('offline')?404:200, text:async()=>'<rss><channel><item><title>Unmatched research</title><link>https://example.com/research</link><pubDate>Sun, 25 Oct 2026 21:31:16 GMT</pubDate></item></channel></rss>'})});
  assert.equal(result.wrote,true);
  assert.equal(result.failures.length,1);
  assert.match(result.failures[0],/offline/);
  assert.equal(JSON.parse(fs.readFileSync(outputPath,'utf8')).article_count,1);
});

test('zero-entry sources warn and count against the healthy majority', async () => {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'routed-feed-'));
 pipeline(dir,['empty-one','empty-two','healthy'].map(id=>({id,name:id,adapter:'rss',url:'https://example.com/'+id,tags:['product_launch']})));
 const result=await refreshRoutedFeed({pipelineDir:dir,outputPath:path.join(dir,'feed.json'),retries:1,fetchImpl:async url=>({ok:true,status:200,text:async()=>url.endsWith('healthy')?'<rss><channel><item><title>Recovered entry</title><link>https://example.com/recovered</link><pubDate>Sun, 25 Oct 2026 21:31:16 GMT</pubDate></item></channel></rss>':'<rss><channel></channel></rss>'})});
 assert.equal(result.wrote,false);assert.equal(result.failures.length,2);assert.ok(result.failures.every(f=>f.includes('zero dated entries')));
});

test('Stack Scout repairs the five shared source records without inventing articles', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-feed-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const metaUrl = 'https://ai.meta.com/blog/'
  const sources = [
    { id: 'deepmind-blog', url: 'https://deepmind.google/blog/', adapter: 'html' },
    {
      id: 'meta-ai-blog',
      url: metaUrl,
      adapter: 'html',
      articleLinkPattern: '^https://ai\\.meta\\.com/blog/[^/?#]+/$',
    },
    { id: 'arxiv-cs-ai', url: 'https://export.arxiv.org/rss/cs.AI', adapter: 'rss' },
    { id: 'arxiv-cs-lg', url: 'https://export.arxiv.org/rss/cs.LG', adapter: 'rss' },
    { id: 'bens-bites', url: 'https://www.bensbites.co/', adapter: 'html' },
  ]
  pipeline(dir, sources.map((source) => ({ ...source, tags: ['open_source'] })))
  const rss = '<rss><channel><item><title>Feed headline</title><link>https://example.com/story</link><pubDate>Fri, 4 Dec 2026 16:00:00 GMT</pubDate></item></channel></rss>'
  const quiet = '<rss version="2.0"><channel><title>arXiv updates</title><pubDate>Sat, 05 Dec 2026 00:00:00 -0500</pubDate><skipDays><day>Saturday</day><day>Sunday</day></skipDays></channel></rss>'
  const responses = new Map([
    ['https://deepmind.google/blog/rss.xml', rss],
    [metaUrl, `<html><body>
      <div class="_amda _amdi"><div class="_amdc">
        <div class="_amdj">Open Source</div>
        <div class="_amde"><a href="/blog/release/">Meta release headline</a></div>
        <div class="_amdj">Dec 4, 2026</div>
      </div></div>
      <div class="_amda"><a href="/blog/undated/">Undated Meta headline</a></div>
      <div class="_amc_">
        <a href="/blog/featured/">Featured Meta headline</a>
        <div class="_amun">December 1, 2026</div>
      </div>
      </body></html>`],
    ['https://rss.arxiv.org/rss/cs.AI', quiet],
    ['https://rss.arxiv.org/rss/cs.LG', quiet],
    ['https://www.bensbites.com/feed', rss.replace('/story', '/bens-bites')],
  ])
  const run = (now) => refreshRoutedFeed({
    pipelineDir: dir,
    now: new Date(now),
    write: false,
    retries: 1,
    fetchImpl: async (url) => {
      assert.ok(responses.has(url), `unexpected source URL: ${url}`)
      return { ok: true, text: async () => responses.get(url) }
    },
  })

  const weekend = await run('2026-12-05T14:30:00Z')
  assert.equal(weekend.coverage.status, 'healthy')
  assert.equal(weekend.coverage.attempted, 5)
  assert.deepEqual(weekend.failures, [])
  assert.deepEqual(weekend.feed.articles.map(({ url, date }) => [url, date]), [
    ['https://example.com/bens-bites', '2026-12-04T16:00:00.000Z'],
    ['https://example.com/story', '2026-12-04T16:00:00.000Z'],
    [`${metaUrl}release/`, '2026-12-04T00:00:00.000Z'],
    [`${metaUrl}featured/`, '2026-12-01T00:00:00.000Z'],
  ])

  responses.set('https://rss.arxiv.org/rss/cs.LG', quiet.replace('</channel>', '<item><title>Broken dates</title></item></channel>'))
  const malformed = await run('2026-12-05T14:30:00Z')
  assert.equal(malformed.coverage.status, 'degraded')
  assert.equal(malformed.failures.length, 1)
  assert.match(malformed.failures[0], /^arxiv-cs-lg .*zero dated entries/)

  const weekday = await run('2026-12-07T14:30:00Z')
  assert.equal(weekday.coverage.failed, 2)
  assert.ok(weekday.failures.every((failure) => /zero dated entries/.test(failure)))
})

test('malformed numeric entities cannot discard an otherwise valid RSS source', () => {
  const xml = '<rss><item><title>Release &#x110000; &#xD800; &#12abc; &#x1F680;</title><link>https://example.com/release</link><pubDate>Sun, 15 Nov 2026 12:00:00 GMT</pubDate><description>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</description></item></rss>'
  const entries = parseRss(xml, {})
  assert.equal(entries.length, 1)
  assert.equal(entries[0].title, 'Release &#x110000; &#xD800; &#12abc; \u{1F680}')
  assert.equal(entries[0].date, '2026-11-15T12:00:00.000Z')
})

test('site filtering preserves unknown scores and refuses unsafe URLs', () => {
  const base = { title: 'Release', url: 'https://example.com/release', date: '2026-11-15T12:00:00Z', importance: 0, tags: [] }
  const now = new Date('2026-11-15T13:00:00Z')
  for (const importance of [null, undefined, '', false, true, NaN, Infinity]) {
    assert.equal(applySiteFilter([{ ...base, importance }], {}, now).length, 0, `score ${String(importance)} stays unknown`)
  }
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', 'file:///example', 'not a url']) {
    assert.equal(applySiteFilter([{ ...base, url }], {}, now).length, 0, url)
  }
  assert.equal(applySiteFilter([base], {}, now).length, 1, 'an explicit numeric zero is known')
  assert.throws(() => applySiteFilter([base], {}, new Date('invalid')), /clock/)
  assert.throws(() => applySiteFilter([base], { min_importance_score: 'invalid' }, now), /importance/)
})

test('filter orders by publication instant and keeps the newest duplicate independently of source order', () => {
  const base = { title: 'Release', url: 'https://example.com/release', importance: 0.7, tags: [] }
  const older = { ...base, title: 'Older', date: '2026-11-15T12:00:00+02:00' }
  const newer = { ...base, title: 'Newer', date: '2026-11-15T11:00:00Z' }
  const third = { ...base, title: 'Third', url: 'https://example.com/third', date: '2026-11-15T10:30:00Z' }
  for (const items of [[older, newer, third], [third, newer, older]]) {
    const result = applySiteFilter(items, {}, new Date('2026-11-15T13:00:00Z'))
    assert.deepEqual(result.map(item => item.title), ['Newer', 'Third'])
    assert.equal(result[0].date, '2026-11-15T11:00:00.000Z')
    assert.equal(result[0].importance, 0.7, 'source score is retained')
  }
})

test('The Verge native Atom and arXiv quiet-day fallback restore three sources', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routed-feed-native-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const overrides = require('../scripts/stackscout-source-overrides.json')
  const ids = ['the-verge-ai', 'arxiv-cs-ai', 'arxiv-cs-lg']
  pipeline(dir, ids.map(id => ({
    id, name: id, adapter: id.startsWith('arxiv-') ? 'rss' : 'html',
    url: 'https://example.com/' + id, tags: ['open_source'],
  })))
  const entry = (id, date = '2026-12-28T21:30:00Z', dateTag = 'published') =>
    `<entry><title>New work by ${id}</title><link rel="alternate" href="https://example.com/${id}"/>
    <${dateTag}>${date}</${dateTag}><summary>Real source text.</summary></entry>`
  const feed = (...entries) => `<feed xmlns="http://www.w3.org/2005/Atom">${entries.join('')}</feed>`
  const atom = (id) => feed(entry(id))
  const quiet = '<rss version="2.0"><channel><title>arXiv</title><pubDate>Tue, 29 Dec 2026 00:00:00 -0500</pubDate><skipDays><day>Saturday</day><day>Sunday</day></skipDays></channel></rss>'
  const bodies = new Map([[overrides['the-verge-ai'].url, atom('the-verge-ai')]])
  for (const id of ids.slice(1)) {
    bodies.set(overrides[id].url, quiet)
    bodies.set(overrides[id].emptyRssFallbackUrl, atom(id))
  }
  const requests = []
  const run = () => refreshRoutedFeed({
    pipelineDir: dir, now: new Date('2026-12-29T14:00:00Z'), write: false, retries: 1,
    fetchImpl: async (url) => {
      requests.push(url)
      assert.ok(bodies.has(url), `unexpected source URL: ${url}`)
      return { ok: true, text: async () => bodies.get(url) }
    },
  })
  const healthy = await run()
  assert.deepEqual(healthy.failures, [])
  assert.equal(healthy.coverage.succeeded, 3)
  assert.equal(healthy.feed.articles.length, 3)
  assert.ok(healthy.feed.articles.every(item => item.date === '2026-12-28T21:30:00.000Z'))
  assert.equal(requests.length, 5)

  const bad = overrides['arxiv-cs-lg'].emptyRssFallbackUrl
  const stale = entry('stale', '2026-12-24T23:00:00Z')
  bodies.set(bad, feed(
    stale,
    entry('future', '2026-12-30T01:00:00Z'),
    entry('updated-only', '2026-12-28T21:30:00Z', 'updated'),
    entry('friday', '2026-12-25T14:00:00Z'),
  ))
  const recovery = await run()
  assert.equal(recovery.coverage.succeeded, 3)
  assert.ok(recovery.feed.articles.some(item => item.url === 'https://example.com/friday' && item.date === '2026-12-25T14:00:00.000Z'))
  assert.ok(recovery.feed.articles.every(item => !/\/(stale|future|updated-only)$/.test(item.url)))

  bodies.set(bad, feed(stale))
  const staleOnly = await run()
  assert.equal(staleOnly.coverage.failed, 1)
  assert.match(staleOnly.failures[0], /^arxiv-cs-lg .*no recent submissions in Atom fallback/)

  bodies.set(bad, '<feed xmlns="http://www.w3.org/2005/Atom"></feed>')
  const degraded = await run()
  assert.equal(degraded.coverage.failed, 1)
  assert.match(degraded.failures[0], /^arxiv-cs-lg .*zero dated entries/)
})
