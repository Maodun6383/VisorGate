// Renders the visual harness (synthetic Google-coloured tiles through the real
// renderer) to PNGs in test-output/. Needs `npm run dev` running and Chrome:
//   CHROME_PATH=/usr/bin/google-chrome node scripts/visual.mjs [http://localhost:5173]
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const base = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
page.on('pageerror', e => console.error('pageerror:', e.message))
await page.goto(`${base}/test/visual/harness.html`)
await page.waitForFunction(() => window.done === true, null, { timeout: 30000 })
const scenes = await page.$$eval('canvas[data-scene]', cs => cs.map(c => ({ name: c.dataset.scene, url: c.toDataURL('image/png') })))
fs.mkdirSync('test-output', { recursive: true })
scenes.forEach((s, i) => {
  fs.writeFileSync(`test-output/scene${i}.png`, Buffer.from(s.url.split(',')[1], 'base64'))
  console.log(`test-output/scene${i}.png  ${s.name}`)
})
await browser.close()
