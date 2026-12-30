#!/usr/bin/env node
/**
 * Real Headless Chrome Auth, CSRF & First-Time Setup Wizard E2E Suite (CDP, zero extra npm deps).
 * Boots ./bin/nexxara-w against an isolated EMPTY temp work-dir with --require-auth and verifies:
 *   A1. Zero-side-effect startup + BFF Auth Gate enforcement (wrong password 401 -> right password 200)
 *   A2. CSRF protection on mutating BFF endpoints (missing X-CSRF-Token -> 403, valid token -> 200/201)
 *   A3. First-time Local Node initialization wizard (with local node password enabled) -> enters Dashboard
 *   A4. Logout / disconnect -> re-login into local node with password -> Dashboard healthy
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/google-chrome'
const BIN_PATH = process.env.NEXXARA_BIN || path.resolve('bin/nexxara-w')
const SHOTS_DIR = process.env.SHOTS_DIR || ''

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      srv.close(() => resolve(addr.port))
    })
    srv.on('error', reject)
  })
}

class CDPClient {
  constructor(wsUrl, baseUrl) {
    this.ws = new WebSocket(wsUrl)
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.nextId = 1
    this.pending = new Map()
    this.handlers = new Map()
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
        else resolve(msg.result)
      } else if (msg.method && this.handlers.has(msg.method)) {
        for (const fn of this.handlers.get(msg.method)) fn(msg.params)
      }
    }
  }

  ready() {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) return resolve()
      this.ws.onopen = () => resolve()
      this.ws.onerror = (e) => reject(e)
    })
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, [])
    this.handlers.get(method).push(fn)
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(`Page eval exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`)
    }
    return res.result?.value
  }

  async waitForText(needle, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const text = await this.eval(`return document.body.innerText || ''`)
      if (text.includes(needle)) return text
      await sleep(120)
    }
    const last = await this.eval(`return (document.body.innerText || '').slice(0, 500)`)
    throw new Error(`Timed out waiting for text "${needle}". Got: ${last}`)
  }

  async clickButtonContaining(needle) {
    const ok = await this.eval(`
      const btns = Array.from(document.querySelectorAll('button'));
      const target = btns.find((b) => (b.innerText || b.getAttribute('title') || '').includes(${JSON.stringify(needle)}) && !b.disabled);
      if (!target) return false;
      target.click();
      return true;
    `)
    if (!ok) throw new Error(`Button containing "${needle}" not found or disabled`)
  }

  async goto(route) {
    await this.send('Page.navigate', { url: `${this.baseUrl}${route}` })
    await sleep(900)
  }

  async screenshot(name) {
    if (!SHOTS_DIR) return
    fs.mkdirSync(SHOTS_DIR, { recursive: true })
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(path.join(SHOTS_DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }

  close() {
    try {
      this.ws.close()
    } catch {}
  }
}

async function run() {
  if (!fs.existsSync(BIN_PATH)) {
    throw new Error(`Binary not found at ${BIN_PATH}. Run "make build" first.`)
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexxara-auth-e2e-'))
  const workDir = path.join(tmpRoot, 'empty-workspace')
  const dataDir = path.join(tmpRoot, 'vault')
  fs.mkdirSync(workDir, { recursive: true })

  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const bffPass = 'NexxaraE2E#2026'
  const localPass = 'LocalPass#2026'

  const env = { ...process.env }
  delete env.http_proxy
  delete env.https_proxy
  delete env.HTTP_PROXY
  delete env.HTTPS_PROXY
  delete env.ALL_PROXY
  delete env.all_proxy

  const server = spawn(
    BIN_PATH,
    [
      '--listen', `127.0.0.1:${port}`,
      '--workdir', workDir,
      '--data-dir', dataDir,
      '--require-auth',
      '--auth-user', 'admin',
      '--auth-pass', bffPass,
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  )

  let serverLogs = ''
  server.stdout.on('data', (d) => (serverLogs += d.toString()))
  server.stderr.on('data', (d) => (serverLogs += d.toString()))

  const chromePort = await getFreePort()
  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--no-proxy-server',
      `--remote-debugging-port=${chromePort}`,
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  const cleanup = () => {
    try { chrome.kill('SIGKILL') } catch {}
    try { server.kill('SIGTERM') } catch {}
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
  }
  process.on('exit', cleanup)

  // Wait for server /_bff/meta
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${baseUrl}/_bff/meta`)
      if (r.ok) break
    } catch {}
    await sleep(150)
  }

  let wsUrl = ''
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${chromePort}/json/list`)).json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) {
        wsUrl = page.webSocketDebuggerUrl
        break
      }
    } catch {}
    await sleep(150)
  }
  if (!wsUrl) throw new Error(`Chrome CDP did not start in time. Server logs:\n${serverLogs}`)

  const cdp = new CDPClient(wsUrl, baseUrl)
  await cdp.ready()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  const errors = []
  let allowExpectedStatus = null
  cdp.on('Runtime.exceptionThrown', (p) => {
    errors.push(`JS Exception: ${p.exceptionDetails?.text} ${p.exceptionDetails?.exception?.description || ''}`)
  })
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      const msg = (p.args || []).map((a) => a.value || a.description).join(' ')
      if (allowExpectedStatus && msg.includes(String(allowExpectedStatus))) return
      errors.push(`Console Error: ${msg}`)
    }
  })
  cdp.on('Network.responseReceived', (p) => {
    if (p.response.status >= 400 && !p.response.url.includes('favicon')) {
      if (allowExpectedStatus && p.response.status === allowExpectedStatus) return
      errors.push(`HTTP ${p.response.status}: ${p.response.url}`)
    }
  })

  const assert = (cond, msg) => {
    if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
  }

  let passed = 0
  const test = async (name, fn) => {
    const before = errors.length
    try {
      await fn()
    } catch (e) {
      if (errors.length > before) {
        console.error(`  [Browser/HTTP Errors during "${name}"]:\n  ${errors.slice(before).join('\n  ')}`)
      }
      throw e
    }
    if (errors.length > before) {
      throw new Error(`Errors during "${name}":\n  ${errors.slice(before).join('\n  ')}`)
    }
    passed++
    console.log(`[PASS] ${name}`)
  }

  try {
    // A1: Zero-side-effect startup & BFF Auth Gate
    await test('A1 Zero-side-effect startup & BFF Auth Gate (wrong pass 401 -> right pass 200)', async () => {
      // Fresh empty workDir must have ZERO files created automatically on startup!
      const filesOnBoot = fs.readdirSync(workDir)
      assert(filesOnBoot.length === 0, `Startup violated zero-side-effect rule! Found files in empty workDir: ${JSON.stringify(filesOnBoot)}`)

      await cdp.goto('/')
      await cdp.waitForText('登录')
      await cdp.screenshot('auth_gate')

      // Unauthenticated BFF profiles request must return 401
      allowExpectedStatus = 401
      const unauthStatus = await cdp.eval(`return (await fetch('/_bff/profiles')).status`)
      assert(unauthStatus === 401, `Expected 401 on unauthenticated /_bff/profiles, got ${unauthStatus}`)

      // Wrong password must fail cleanly
      await cdp.eval(`
        const u = document.querySelector('input[type="text"]');
        const p = document.querySelector('input[type="password"]');
        const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        set.call(u, 'admin'); u.dispatchEvent(new Event('input', { bubbles: true }));
        set.call(p, 'wrong-password'); p.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.clickButtonContaining('登录')
      await sleep(350)
      const stillOnGate = await cdp.eval(`return Boolean(document.querySelector('input[type="password"]'))`)
      assert(stillOnGate, 'Wrong password should remain on login gate')
      allowExpectedStatus = null

      // Correct password unlocks the workspace
      await cdp.eval(`
        const p = document.querySelector('input[type="password"]');
        const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        set.call(p, ${JSON.stringify(bffPass)}); p.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.clickButtonContaining('登录')
      await cdp.waitForText('本地节点尚未初始化')
    })

    // A2: CSRF enforcement on mutating BFF endpoints
    await test('A2 CSRF protection: missing X-CSRF-Token rejected (403), valid token accepted', async () => {
      allowExpectedStatus = 403
      const noCsrf = await cdp.eval(`
        const r = await fetch('/_bff/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'csrf-probe', kind: 'node_http', baseUrl: 'https://127.0.0.1:9443', authType: 'none' }),
        });
        return r.status;
      `)
      allowExpectedStatus = null
      assert(noCsrf === 403, `Expected 403 without X-CSRF-Token, got ${noCsrf}`)

      const withCsrf = await cdp.eval(`
        const m = document.cookie.match(/(?:^|;\\s*)nexxara_w_csrf=([^;]+)/);
        const csrf = m ? decodeURIComponent(m[1]) : '';
        const r = await fetch('/_bff/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify({ name: 'csrf-ok', kind: 'node_http', baseUrl: 'https://127.0.0.1:9443', authType: 'none' }),
        });
        const body = await r.json();
        const del = await fetch('/_bff/profiles/' + encodeURIComponent(body.id), {
          method: 'DELETE',
          headers: { 'X-CSRF-Token': csrf },
        });
        return { postStatus: r.status, delStatus: del.status, hasCsrf: Boolean(csrf) };
      `)
      assert(
        withCsrf.hasCsrf && (withCsrf.postStatus === 200 || withCsrf.postStatus === 201) && withCsrf.delStatus === 200,
        `CSRF-protected profile CRUD failed: ${JSON.stringify(withCsrf)}`,
      )
    })

    // A3: First-time Local Node Setup Wizard (with local password enabled) -> enters Access & Dashboard
    await test('A3 First-time Local Node Setup Wizard (password-protected) -> Access & Dashboard', async () => {
      const socksPort = await getFreePort()
      const httpPort = await getFreePort()
      await cdp.clickButtonContaining('初始化本地节点')
      await cdp.waitForText('启用访问密码')
      await cdp.eval(`
        const nums = document.querySelectorAll('input[type="number"]');
        const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        if (nums[0]) { set.call(nums[0], String(${socksPort})); nums[0].dispatchEvent(new Event('input', { bubbles: true })); }
        if (nums[1]) { set.call(nums[1], String(${httpPort})); nums[1].dispatchEvent(new Event('input', { bubbles: true })); }
        const cb = document.querySelector('input[type="checkbox"]');
        if (cb && !cb.checked) cb.click();
      `)
      await sleep(200)
      await cdp.eval(`
        const u = document.querySelector('input[placeholder="用户名"]');
        const p = document.querySelector('input[placeholder="密码"]');
        const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        if (u) { set.call(u, 'admin'); u.dispatchEvent(new Event('input', { bubbles: true })); }
        if (p) { set.call(p, ${JSON.stringify(localPass)}); p.dispatchEvent(new Event('input', { bubbles: true })); }
      `)
      await cdp.clickButtonContaining('启动并进入')
      // Wait for SPA navigation to /access AND initialized inbound endpoint to render
      const deadline = Date.now() + 12000
      while (Date.now() < deadline) {
        const state = await cdp.eval(`return { path: window.location.pathname, text: document.body.innerText || '' }`)
        if (state.path === '/access' && state.text.includes('socks-in')) break
        await sleep(150)
      }
      const afterSetup = await cdp.eval(`return { path: window.location.pathname, tokenLen: (sessionStorage.getItem('nx_w_session_token') || '').length }`)
      assert(afterSetup.path === '/access', `Expected navigation to /access after local setup, got ${afterSetup.path}`)
      assert(afterSetup.tokenLen > 10, `Expected local session token persisted in sessionStorage, got len=${afterSetup.tokenLen}`)
      assert(fs.existsSync(path.join(workDir, 'manager.yaml')), 'Expected manager.yaml created after local setup wizard')
      const mgrRaw = fs.readFileSync(path.join(workDir, 'manager.yaml'), 'utf8')
      assert(mgrRaw.includes('argon2id:$argon2id$') && !mgrRaw.includes(localPass), 'Expected manager.yaml password hashed with argon2id (never plaintext)!')
      await cdp.goto('/dashboard')
      await cdp.waitForText('节点进程遥测', 10000)
      await cdp.screenshot('auth_setup_dashboard')
    })

    // A4: Disconnect / Logout -> Re-Login with Local Node Password -> Dashboard
    await test('A4 Disconnect -> Re-login to password-protected local node -> Dashboard', async () => {
      // Disconnecting probes /api/v1/auth/me on /connect to detect whether local password is required (expected 401)
      allowExpectedStatus = 401
      await cdp.eval(`
        const btn = document.querySelector('header button[title*="退出"]') || document.querySelector('header button[title*="Disconnect"]');
        if (btn) btn.click();
      `)
      await cdp.waitForText('本地管理')
      await cdp.waitForText('密码')
      await sleep(200)
      allowExpectedStatus = null
      await cdp.eval(`
        const u = document.querySelector('input[type="text"]');
        const p = document.querySelector('input[type="password"]');
        const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        if (u && !u.value) { set.call(u, 'admin'); u.dispatchEvent(new Event('input', { bubbles: true })); }
        if (p) { set.call(p, ${JSON.stringify(localPass)}); p.dispatchEvent(new Event('input', { bubbles: true })); }
      `)
      await cdp.clickButtonContaining('进入控制台')
      await cdp.waitForText('总览', 10000)
    })

    console.log(`\nALL ${passed}/4 AUTH & FIRST-TIME SETUP BROWSER E2E SCENARIOS PASSED (0 console errors, 0 unexpected HTTP errors)`)
  } finally {
    cdp.close()
    cleanup()
  }
  process.exit(0)
}

run().catch((err) => {
  console.error('\n[AUTH E2E FAILED]', err.message)
  process.exit(1)
})
