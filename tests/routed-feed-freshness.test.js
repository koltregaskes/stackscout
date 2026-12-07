const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const {
  HARD_MAX_DAYS,
  MISSING_SOURCE,
  WARN_AFTER_DAYS,
  assessRoutedFeedFreshness,
  formatReport,
} = require('../scripts/check-routed-feed-freshness')

const now = new Date('2026-10-26T06:30:00.000Z')

function feedAt(iso) {
  return {
    generated: iso,
    site: 'Stack Scout',
    article_count: 1,
    articles: [{ title: 'Release', url: 'https://example.com/release', date: iso }],
  }
}

test('a feed younger than one day does not warn', () => {
  const generated = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString()
  const assessment = assessRoutedFeedFreshness(feedAt(generated), now)

  assert.equal(assessment.warn, false)
  assert.equal(assessment.hardFail, false)
  assert.ok(assessment.ageDays < WARN_AFTER_DAYS)
})


test('a fresh empty feed does not warn', () => {
  const generated = new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString()
  const assessment = assessRoutedFeedFreshness({
    ...feedAt(generated),
    article_count: 0,
    articles: [],
  }, now)

  assert.equal(assessment.warn, false)
  assert.equal(assessment.hardFail, false)
  assert.equal(assessment.newestItemAt, generated)
})

test('a one-day-old feed warns before the three-day build gate', () => {
  const generated = new Date(now.getTime() - WARN_AFTER_DAYS * 86_400_000).toISOString()
  const assessment = assessRoutedFeedFreshness(feedAt(generated), now)

  assert.equal(assessment.warn, true)
  assert.equal(assessment.hardFail, false)
  assert.ok(assessment.ageDays < HARD_MAX_DAYS)
  assert.match(formatReport(assessment), /central news router exported Stack Scout/)
  assert.match(MISSING_SOURCE, /central news router/)
  assert.match(MISSING_SOURCE, /Mac publisher imported and published the export/)
})

test('the scheduled workflow runs this check every day', () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, '..', '.github', 'workflows', 'routed-feed-freshness.yml'),
    'utf8',
  )

  assert.match(workflow, /cron: '30 6 \* \* \*'/)
  assert.match(workflow, /node scripts\/check-routed-feed-freshness\.js/)
  assert.match(workflow, /workflow_dispatch:/)
  assert.doesNotMatch(workflow, /contents: write/)
})

test('future source or acquisition timestamps cannot report fresh',()=>{const future='2026-10-27T06:30:00Z';assert.throws(()=>assessRoutedFeedFreshness(feedAt(future),now),/future/);assert.throws(()=>assessRoutedFeedFreshness({...feedAt(now.toISOString()),articles:[{date:future}]},now),/future/);});

// Source missingness must be rejected before JavaScript Date coercion.
test('freshness rejects missing and non-text source timestamps', () => {
  for (const value of [null, undefined, '', ' ', 0, false, []]) {
    assert.throws(() => assessRoutedFeedFreshness({ ...feedAt(now.toISOString()), generated: value }, now), /generated timestamp/)
    assert.throws(() => assessRoutedFeedFreshness({ ...feedAt(now.toISOString()), articles: [{ date: value }] }, now), /article 1 date/)
  }
  assert.throws(() => assessRoutedFeedFreshness(feedAt(now.toISOString()), null), /clock/)
})
