const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { runInNewContext } = require('node:vm')
const test = require('node:test')

const root = path.join(__dirname, '..')
const countScript = readFileSync(path.join(root, 'assets/goatcounter.js'), 'utf8')

test('the committed Pages homepage contains no analytics script or CSP endpoint', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8')
  assert.doesNotMatch(html, /goatcounter/)
})

test('the counter sends the page path only and respects browser opt-outs', () => {
  const requests = []
  const visit = navigator => runInNewContext(countScript, {
    fetch: async (url, options) => requests.push({ url, options }),
    navigator,
    URL,
    location: new URL('https://koltregaskes.github.io/stackscout/catalog/?secret=value#section'),
  })
  visit({ globalPrivacyControl: true })
  visit({ doNotTrack: '1' })
  assert.equal(requests.length, 0)

  visit({})
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url.href, 'https://stackscout.goatcounter.com/count?p=%2Fstackscout%2Fcatalog%2F')
  assert.equal(requests[0].options.credentials, 'omit')
  assert.equal(requests[0].options.referrerPolicy, 'no-referrer')
})
