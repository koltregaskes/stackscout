const crypto = require('crypto')
const { isDate } = require('node:util').types
const { classifyArticle, uniqueArticles } = require('./article-relevance')
const { validateCoverage } = require('./source-coverage')

const ROUTED_NEWS_PUBLIC_PATH = 'data/news-feed-latest.json'
const DEFAULT_MAX_ROUTED_NEWS_AGE_DAYS = 3

const NAMED_HTML_ENTITIES = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
}

function decodeHtmlEntities(value) {
  return String(value || '').replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z]+);/gi, (match, entity) => {
    const lowerEntity = entity.toLowerCase()
    if (lowerEntity.startsWith('#')) {
      const hex = lowerEntity.startsWith('#x')
      const codePoint = Number.parseInt(lowerEntity.slice(hex ? 2 : 1), hex ? 16 : 10)
      // Preserve malformed references as text instead of crashing a whole source.
      if (!Number.isInteger(codePoint) || codePoint > 0x10ffff
        || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return match
      return String.fromCodePoint(codePoint)
    }
    return NAMED_HTML_ENTITIES[lowerEntity] ?? match
  })
}

function normaliseMojibake(value) {
  return String(value || '')
    .replaceAll('Â·', '·')
    .replaceAll('â€™', '’')
    .replaceAll('â€œ', '“')
    .replaceAll('â€', '”')
    .replaceAll('â€“', '–')
    .replaceAll('â€”', '—')
    .replaceAll('â€¦', '…')
}

function cleanPublicText(value) {
  return decodeHtmlEntities(
    normaliseMojibake(value)
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(?:p|li|h[1-6])>/gi, '. ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .replace(/(?:\.\s*){2,}/g, '. ')
    .trim()
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function truncate(value, maxLength = 360) {
  const text = String(value || '').trim()
  if (text.length <= maxLength) return text
  const budget = maxLength - 1
  const slice = text.slice(0, budget)
  const lastSpace = slice.lastIndexOf(' ')
  const clipped = lastSpace > Math.floor(budget * 0.6) ? slice.slice(0, lastSpace) : slice
  return `${clipped.trimEnd()}…`
}

function parseDate(value, label) {
  // Genuine Dates can cross VM realms; instanceof rejects those valid clocks.
  // The native brand check also rejects objects spoofing Symbol.toStringTag.
  const hasValue = (typeof value === 'string' && value.trim()) || isDate(value)
  const parsed = new Date(hasValue ? value : '')
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Stack Scout routed news ${label} is missing or invalid.`)
  }
  return parsed
}

function projectName(article) {
  const source = cleanPublicText(article.source)
  const namedSource = source.split('·').at(-1)?.trim()
  if (namedSource) return namedSource

  try {
    return new URL(article.url).hostname.replace(/^www\./, '')
  } catch {
    return 'External source'
  }
}

// Identify first-party posts by their destination and the feed that supplied them.
const PUBLISHER_SOURCES = [
  ['openai.com', /^openai\b/i],
  ['developers.openai.com', /^openai\b/i],
  ['anthropic.com', /^anthropic\b/i],
  ['platform.claude.com', /^(?:anthropic|claude)\b/i],
  ['docs.claude.com', /^(?:anthropic|claude)\b/i],
  ['ai.google.dev', /^(?:google|gemini)\b/i],
  ['aistudio.google.com', /^(?:google|gemini)\b/i],
  ['blog.google', /^google\b/i],
  ['blog.cloudflare.com', /^cloudflare\b/i],
  ['developers.cloudflare.com', /^cloudflare\b/i],
  ['vercel.com', /^vercel\b/i],
  ['github.blog', /^github\b/i],
  ['blog.github.com', /^github\b/i],
  ['supabase.com', /^supabase\b/i],
  ['huggingface.co', /^hugging face\b/i],
  ['mistral.ai', /^mistral\b/i],
  ['modelcontextprotocol.io', /^mcp\b/i],
  ['blog.modelcontextprotocol.io', /^mcp\b/i],
  ['perplexity.ai', /^perplexity\b/i],
  ['docs.perplexity.ai', /^perplexity\b/i],
  ['help.make.com', /^make\b/i],
  ['docs.n8n.io', /^n8n\b/i],
]

function isReleaseFeedEntry(url, source) {
  return url.hostname === 'github.com' &&
    /^\/[^/]+\/[^/]+\/releases\/tag\/[^/]+\/?$/.test(url.pathname) &&
    /^GitHub Releases\s*·\s*\S/i.test(source)
}

function isPrimaryUpdate(update) {
  const url = new URL(update.sourceUrl)
  if (url.protocol !== 'https:') return false
  // The manual catalogue updates cite the publisher or project repository.
  if (!update.externalSignal) return true
  return isReleaseFeedEntry(url, update.sourceLabel) ||
    PUBLISHER_SOURCES.some(([host, source]) =>
      url.hostname.replace(/^www\./, '') === host && source.test(update.sourceLabel))
}

function selectLeadUpdate(updates) {
  return updates.find(isPrimaryUpdate)
}

function updateKind(article, tags) {
  if (tags.includes('github_release')) return 'release'
  if (tags.includes('api_update')) return 'API update'
  if (tags.includes('mcp')) return 'MCP update'
  if (tags.includes('open_source') && !tags.includes('product_launch')) return 'open-source tool'
  if (/\/releases?\//i.test(article.url)) return 'release'
  if (/\b(?:launch(?:es|ed)?|introduc(?:es|ed)|unveil(?:s|ed)?)\b/i.test(article.title)) return 'tool launch'
  return 'tool update'
}

function stableId(article, publishedAt) {
  const digest = crypto
    .createHash('sha256')
    .update(`${article.url}\n${article.title}\n${publishedAt}`)
    .digest('hex')
    .slice(0, 16)
  return `routed-${digest}`
}

function resolveMaxAgeDays(maxAgeDays) {
  if (maxAgeDays != null) {
    return Number(maxAgeDays)
  }

  // Emergency switch only. A positive STACKSCOUT_ROUTED_FEED_MAX_AGE_DAYS
  // widens the gate for one run. Callers that pass maxAgeDays keep that limit.
  const envMaxAgeDays = Number(process.env.STACKSCOUT_ROUTED_FEED_MAX_AGE_DAYS)
  if (Number.isFinite(envMaxAgeDays) && envMaxAgeDays > 0) {
    return envMaxAgeDays
  }

  return DEFAULT_MAX_ROUTED_NEWS_AGE_DAYS
}

function assertRoutedNewsFeed(
  feed,
  {
    now = new Date(),
    maxAgeDays,
    expectedSite = 'Stack Scout',
  } = {},
) {
  if (!feed || typeof feed !== 'object' || Array.isArray(feed)) {
    throw new Error('Stack Scout routed news feed is missing.')
  }
  if (feed.site !== expectedSite) {
    throw new Error(`Stack Scout routed news feed site must be "${expectedSite}", received "${feed.site || 'missing'}".`)
  }
  if (!Array.isArray(feed.articles)) {
    throw new Error('Stack Scout routed news feed has no articles.')
  }
  if (Number(feed.article_count) !== feed.articles.length) {
    throw new Error(
      `Stack Scout routed news article_count is ${feed.article_count}; expected ${feed.articles.length}.`,
    )
  }

  const nowDate = parseDate(now, 'verification clock')
  const generatedAt = parseDate(feed.generated, 'generated timestamp')
  const effectiveMaxAgeDays = resolveMaxAgeDays(maxAgeDays)
  const maxAgeMs = effectiveMaxAgeDays * 86_400_000
  const futureToleranceMs = 5 * 60_000
  const generatedAgeMs = nowDate.getTime() - generatedAt.getTime()

  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
    throw new Error('Stack Scout routed news maximum age must be a positive number of days.')
  }
  if (generatedAgeMs < -futureToleranceMs) {
    throw new Error('Stack Scout routed news generated timestamp is in the future.')
  }
  if (generatedAgeMs > maxAgeMs) {
    throw new Error(
      `Stack Scout routed news feed is ${(generatedAgeMs / 86_400_000).toFixed(1)} days old; maximum is ${effectiveMaxAgeDays}.`,
    )
  }

  const articleDates = feed.articles.map((article, index) => {
    if (!article?.title || !article?.url) {
      throw new Error(`Stack Scout routed news article ${index + 1} is missing title or URL.`)
    }

    let parsedUrl
    try {
      parsedUrl = new URL(article.url)
    } catch {
      throw new Error(`Stack Scout routed news article ${index + 1} has an invalid URL.`)
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error(`Stack Scout routed news article ${index + 1} URL must use HTTP or HTTPS.`)
    }

    return parseDate(article.date, `article ${index + 1} date`)
  })

  const newestItemAt = articleDates.length
    ? new Date(Math.max(...articleDates.map((date) => date.getTime())))
    : generatedAt
  if (articleDates.length > 0) {
    const newestItemAgeMs = nowDate.getTime() - newestItemAt.getTime()
    if (newestItemAgeMs < 0) {
      throw new Error('Stack Scout routed news newest article timestamp is in the future.')
    }
    if (newestItemAgeMs > maxAgeMs) {
      throw new Error(
        `Stack Scout routed news newest article is ${(newestItemAgeMs / 86_400_000).toFixed(1)} days old; maximum is ${effectiveMaxAgeDays}.`,
      )
    }
  }

  return {
    consumerPath: ROUTED_NEWS_PUBLIC_PATH,
    generatedAt: generatedAt.toISOString(),
    newestItemAt: newestItemAt.toISOString(),
    itemCount: feed.articles.length,
  }
}

function compileRoutedNewsFeed(feed, options = {}) {
  const provenance = assertRoutedNewsFeed(feed, options)
  const coverage = feed.acquisition === undefined ? null : validateCoverage(feed.acquisition)
  if (coverage?.status === 'failed') throw new Error('Source coverage is too low to publish this feed.')
  const byUrl = new Map()
  for (const entry of feed.articles) {
    const article = {
      ...entry,
      title: cleanPublicText(entry.title),
      summary: cleanPublicText(entry.summary || entry.title),
      source: cleanPublicText(entry.source),
    }
    const url = new URL(article.url)
    article.editorialTags = isReleaseFeedEntry(url, article.source)
      ? ['github_release']
      : classifyArticle(article).tags
    if (!article.editorialTags.length || article.editorialTags.some(tag => tag === 'crypto' || tag === 'research_paper')) continue

    const primary = isPrimaryUpdate({ sourceUrl: article.url, sourceLabel: article.source, externalSignal: true })
    const previous = byUrl.get(article.url)
    const newer = previous && Date.parse(article.date) > Date.parse(previous.article.date)
    if (!previous || (primary && !previous.primary) || (primary === previous.primary && newer)) {
      byUrl.set(article.url, { article, primary })
    }
  }
  const articles = uniqueArticles([...byUrl.values()].map(({ article }) => article).sort((left, right) => Date.parse(right.date) - Date.parse(left.date)))
  const updates = articles.map((article) => {
    const publishedAtIso = parseDate(article.date, 'article date').toISOString()
    const sourceProject = projectName(article)
    return {
      id: stableId(article, publishedAtIso),
      toolSlug: null,
      kind: updateKind(article, article.editorialTags),
      title: article.title,
      summary: truncate(article.summary || article.title),
      publishedAt: publishedAtIso.slice(0, 10),
      publishedAtIso,
      sourceLabel: cleanPublicText(article.source) || sourceProject,
      sourceUrl: article.url,
      projectName: sourceProject,
      externalSignal: true,
    }
  })

  return {
    updates,
    provenance: {
      ...provenance,
      coverage,
      consumedItems: updates.length,
    },
  }
}

function mergeUpdates(staticUpdates, routedUpdates) {
  const seenUrls = new Set()
  return [...routedUpdates, ...staticUpdates]
    .filter((item) => {
      const key = item.sourceUrl || item.id
      if (seenUrls.has(key)) return false
      seenUrls.add(key)
      return true
    })
    .sort(compareUpdatesNewestFirst)
}

function compareUpdatesNewestFirst(left, right) {
  const leftTimestamp = left.publishedAtIso || left.publishedAt || ''
  const rightTimestamp = right.publishedAtIso || right.publishedAt || ''
  return rightTimestamp.localeCompare(leftTimestamp)
}

module.exports = {
  DEFAULT_MAX_ROUTED_NEWS_AGE_DAYS,
  ROUTED_NEWS_PUBLIC_PATH,
  resolveMaxAgeDays,
  selectLeadUpdate,
  assertRoutedNewsFeed,
  cleanPublicText,
  decodeHtmlEntities,
  compareUpdatesNewestFirst,
  compileRoutedNewsFeed,
  escapeHtml,
  mergeUpdates,
  truncate,
}
