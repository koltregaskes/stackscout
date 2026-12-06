import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = process.argv[2]
if (!output || !path.isAbsolute(output)) throw new Error('Pass an absolute path for the Pages staging directory.')

const analytics = process.env.STACKSCOUT_GOATCOUNTER === '1'
const publicPaths = [
  '.nojekyll', '.well-known', 'assets', 'about', 'articles', 'catalog', 'categories',
  'collections', 'contact', 'data', 'method', 'privacy', 'radar', 'tools', 'updates',
  '404.html', 'index.html', 'app.js', 'article.css', 'pwa.js', 'service-worker.js',
  'styles.css', 'manifest.json', 'sitemap.xml', 'rss.xml', 'llms.txt', 'robots.txt',
  'icon.svg', 'social-preview.png', 'seo-config.json',
]
const files = execFileSync('git', ['ls-files', '-z', '--', ...publicPaths], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(Boolean)

mkdirSync(output)
for (const file of files) {
  if (!analytics && file === 'assets/goatcounter.js') continue
  const source = path.join(root, file)
  const target = path.join(output, file)
  mkdirSync(path.dirname(target), { recursive: true })

  if (analytics && file.endsWith('.html') && !file.startsWith('articles/')) {
    const html = readFileSync(source, 'utf8')
    const directive = "connect-src 'self';"
    if (!html.includes(directive) || !html.includes('</body>')) {
      throw new Error(`Cannot configure analytics in ${file}`)
    }
    const script = path.posix.relative(path.posix.dirname(file), 'assets/goatcounter.js')
    writeFileSync(target, html.replace(directive, "connect-src 'self' https://stackscout.goatcounter.com;")
      .replace('</body>', `  <script src="${script}" defer></script>\n  </body>`))
  } else if (analytics && file === 'service-worker.js') {
    const worker = readFileSync(source, 'utf8')
    const revision = createHash('sha256').update(readFileSync(path.join(root, 'assets/goatcounter.js'))).digest('hex').slice(0, 12)
    writeFileSync(target, worker.replace(/^(const CACHE_NAME = '[^']+)'$/m, `$1-analytics-${revision}'`))
  } else {
    copyFileSync(source, target)
  }
}
