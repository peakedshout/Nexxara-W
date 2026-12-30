#!/usr/bin/env node
/**
 * Real Headless Chrome Multi-Node & Full-Flow E2E Test Suite (CDP, zero extra npm deps).
 * Automatically launches the isolated 4-node real mTLS simulator (tests/sim:
 * seed-coord + outbound_only entry-gw + public exit-hk + leaf-c1), then verifies:
 *   M1. L4 real 4-node cluster graph (3 backbone peers + federation edges + live 叶端 toggle)
 *   M2. Multi-node Cluster governance (3 backbone rows, outbound_only ReverseRpc summary,
 *       cross-node resolve?detail=true, live leaf ban/kick -> admission blacklist -> unban)
 *   M3. Real Tier-2 Step-Up cross-node remote takeover (seed-coord -> exit-hk -> view exit-hk-relay -> exit)
 *   M4. Instances ProtocolDrawer + Managed Self-Signed TLS cert + 409 CERT_IN_USE + Save & Apply
 *   M5. Real data-plane HTTP proxy traffic through seed-split -> Dashboard live telemetry
 *   M6. Hub Profile Vault CRUD security check (zero plaintext secret leakage)
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import readline from 'node:readline'

const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/google-chrome'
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

function httpGetViaProxy(proxyHostPort, targetUrl) {
  const [host, portStr] = proxyHostPort.split(':')
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host,
        port: Number(portStr),
        method: 'GET',
        path: targetUrl,
        headers: { Host: new URL(targetUrl).host },
        timeout: 8000,
      },
      (res) => {
        let data = ''
        res.on('data', (c) => (data += c))
        res.on('end', () => resolve({ status: res.statusCode, body: data }))
      },
    )
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy(new Error('proxy request timeout'))
    })
    req.end()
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
    await sleep(950)
  }

  async screenshot(name) {
    if (!SHOTS_DIR) return
    fs.mkdirSync(SHOTS_DIR, { recursive: true })
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(path.join(SHOTS_DIR, `${name}.png`), Buffer.from(data, 'base64'))
  }

  async mouseClick(x, y, clickCount = 1) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount })
  }

  async getNodeRectByText(needle) {
    const rect = await this.eval(`
      const n = Array.from(document.querySelectorAll('.react-flow__node')).find((el) => (el.innerText || '').includes(${JSON.stringify(needle)}));
      if (!n) return null;
      const r = n.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    `)
    if (!rect) throw new Error(`ReactFlow node containing "${needle}" not found`)
    return rect
  }

  close() {
    try {
      this.ws.close()
    } catch {}
  }
}

async function startSimulator() {
  const simPort = await getFreePort()
  const env = { ...process.env, GOTOOLCHAIN: 'auto' }
  delete env.http_proxy
  delete env.https_proxy
  delete env.HTTP_PROXY
  delete env.HTTPS_PROXY
  delete env.ALL_PROXY
  delete env.all_proxy

  const proc = spawn('go', ['run', './tests/sim', '--listen', `127.0.0.1:${simPort}`], {
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stderrBuf = ''
  proc.stderr.on('data', (d) => {
    stderrBuf += d.toString()
  })

  const info = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Simulator did not emit SIM_READY within 35s.\nStderr:\n${stderrBuf.slice(-1200)}`))
    }, 35000)

    const rl = readline.createInterface({ input: proc.stdout })
    rl.on('line', (line) => {
      if (line.startsWith('SIM_READY ')) {
        clearTimeout(timer)
        rl.close()
        try {
          resolve(JSON.parse(line.slice('SIM_READY '.length)))
        } catch (err) {
          reject(err)
        }
      }
    })
    proc.on('exit', (code) => {
      clearTimeout(timer)
      rl.close()
      reject(new Error(`Simulator exited early with code ${code}.\nStderr:\n${stderrBuf.slice(-1200)}`))
    })
  })

  return { proc, info }
}

async function run() {
  const { proc: simProc, info: sim } = await startSimulator()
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
    try {
      chrome.kill('SIGKILL')
    } catch {}
    try {
      if (simProc.pid) process.kill(-simProc.pid, 'SIGTERM')
    } catch {}
    try {
      simProc.kill('SIGKILL')
    } catch {}
  }
  process.on('exit', cleanup)

  let wsUrl = ''
  for (let i = 0; i < 40; i++) {
    try {
      const resp = await fetch(`http://127.0.0.1:${chromePort}/json/list`)
      const list = await resp.json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) {
        wsUrl = page.webSocketDebuggerUrl
        break
      }
    } catch {}
    await sleep(150)
  }
  if (!wsUrl) throw new Error('Chrome CDP did not start in time')

  const cdp = new CDPClient(wsUrl, sim.url)
  await cdp.ready()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })

  const errors = []
  let allowExpected409 = false
  let allowExpected401StepUp = false
  let capturedTargetAuth = ''
  cdp.on('Network.requestWillBeSent', (p) => {
    const hdrs = p.request?.headers || {}
    const ta = hdrs['X-Target-Authorization'] || hdrs['x-target-authorization']
    if (ta && ta.startsWith('Bearer nxs1.')) {
      capturedTargetAuth = ta
    }
  })
  cdp.on('Runtime.exceptionThrown', (p) => {
    errors.push(`JS Exception: ${p.exceptionDetails?.text} ${p.exceptionDetails?.exception?.description || ''}`)
  })
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      const msg = (p.args || []).map((a) => a.value || a.description).join(' ')
      if (allowExpected409 && msg.includes('409')) return
      if (allowExpected401StepUp && msg.includes('401')) return
      errors.push(`Console Error: ${msg}`)
    }
  })
  cdp.on('Network.responseReceived', (p) => {
    if (p.response.status >= 400 && !p.response.url.includes('favicon')) {
      if (allowExpected409 && p.response.status === 409 && p.response.url.includes('/assets/certs/')) return
      if (allowExpected401StepUp && p.response.status === 401 && p.response.url.includes('/proxy/')) return
      errors.push(`HTTP ${p.response.status}: ${p.response.url}`)
    }
  })

  const assert = (cond, msg) => {
    if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
  }

  let passed = 0
  const test = async (name, fn) => {
    const errCountBefore = errors.length
    try {
      await fn()
    } catch (e) {
      if (errors.length > errCountBefore) {
        console.error(`  [Browser/HTTP Errors during "${name}"]:\n  ${errors.slice(errCountBefore).join('\n  ')}`)
      }
      throw e
    }
    if (errors.length > errCountBefore) {
      throw new Error(`Errors during "${name}":\n  ${errors.slice(errCountBefore).join('\n  ')}`)
    }
    passed++
    console.log(`[PASS] ${name}`)
  }

  try {
    // M1: Real 4-node L4 Cluster Topology (3 backbone peers + federation edges + live 叶端 toggle)
    await test('M1 Multi-Node L4 Topology: 3 backbone nodes, federation edges, live 叶端 toggle -> leaf-c1', async () => {
      await cdp.goto('/topology?mode=mesh')
      await cdp.waitForText('exit-hk')
      await cdp.waitForText('entry-gw')
      for (let i = 0; i < 25; i++) {
        const ok = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length >= 3 && document.querySelectorAll('.react-flow__edge').length >= 2`)
        if (ok) break
        await sleep(150)
      }
      await sleep(400)

      const backboneGeom = await cdp.eval(`
        const canvas = document.querySelector('[data-tour="topo-canvas"]').getBoundingClientRect();
        const nodes = Array.from(document.querySelectorAll('.react-flow__node')).map((n) => ({
          id: n.getAttribute('data-id') || '',
          txt: n.innerText || '',
          r: n.getBoundingClientRect(),
        }));
        const visible = nodes.filter((n) => n.r.width > 40 && n.r.left >= canvas.left - 6 && n.r.right <= canvas.right + 6 && n.r.top >= canvas.top - 6 && n.r.bottom <= canvas.bottom + 6);
        const edges = document.querySelectorAll('.react-flow__edge').length;
        // Check pairwise bounding-box non-overlap
        let overlaps = 0;
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i].r, b = nodes[j].r;
            if (a.left < b.right - 4 && a.right > b.left + 4 && a.top < b.bottom - 4 && a.bottom > b.top + 4) overlaps++;
          }
        }
        return { total: nodes.length, visible: visible.length, edges, overlaps, ids: nodes.map((n) => n.id) };
      `)
      assert(backboneGeom.total >= 3 && backboneGeom.visible === backboneGeom.total, `Backbone L4 nodes off-screen or missing: ${JSON.stringify(backboneGeom)}`)
      assert(backboneGeom.edges >= 2, `Expected >=2 federation edges in 3-backbone L4 graph, got ${JSON.stringify(backboneGeom)}`)
      assert(backboneGeom.overlaps === 0, `Overlapping cards in 3-backbone L4 graph! ${JSON.stringify(backboneGeom)}`)
      await cdp.screenshot('multi_l4_backbone')

      // Toggle 叶端 (includeLeaves=true) -> leaf-c1 + leaf_attach edge appear cleanly
      await cdp.clickButtonContaining('叶端')
      await cdp.waitForText('leaf-c1')
      await sleep(700)
      const leafGeom = await cdp.eval(`
        const canvas = document.querySelector('[data-tour="topo-canvas"]').getBoundingClientRect();
        const nodes = Array.from(document.querySelectorAll('.react-flow__node')).map((n) => ({
          id: n.getAttribute('data-id') || '',
          txt: n.innerText || '',
          r: n.getBoundingClientRect(),
        }));
        const visible = nodes.filter((n) => n.r.width > 40 && n.r.left >= canvas.left - 6 && n.r.right <= canvas.right + 6 && n.r.top >= canvas.top - 6 && n.r.bottom <= canvas.bottom + 6);
        const edges = document.querySelectorAll('.react-flow__edge').length;
        let overlaps = 0;
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i].r, b = nodes[j].r;
            if (a.left < b.right - 4 && a.right > b.left + 4 && a.top < b.bottom - 4 && a.bottom > b.top + 4) overlaps++;
          }
        }
        return { total: nodes.length, visible: visible.length, edges, overlaps, hasLeaf: nodes.some((n) => n.txt.includes('leaf-c1') || n.id.includes('leaf')) };
      `)
      assert(leafGeom.total >= 4 && leafGeom.visible === leafGeom.total && leafGeom.hasLeaf, `Leaf L4 graph invalid: ${JSON.stringify(leafGeom)}`)
      assert(leafGeom.edges >= 3 && leafGeom.overlaps === 0, `Leaf L4 edges/overlaps invalid: ${JSON.stringify(leafGeom)}`)
      await cdp.screenshot('multi_l4_with_leaves')

      // Click outbound_only entry-gw node -> inspector displays its properties
      const entryRect = await cdp.getNodeRectByText('entry-gw')
      await cdp.mouseClick(entryRect.cx, entryRect.cy)
      await cdp.waitForText('entry-gw')
    })

    // M2: Real Multi-Node Cluster Governance (3 backbone peers, outbound_only ReverseRpc summary, resolve exit-hk, live leaf ban & unban)
    await test('M2 Multi-Node Cluster Page: 3 peers, outbound_only summary, resolve exit-hk, live leaf ban/unban', async () => {
      await cdp.goto('/cluster')
      await cdp.waitForText('sim-mesh')
      await cdp.waitForText('exit-hk')
      await cdp.waitForText('entry-gw')
      await cdp.waitForText('leaf-c1')
      await cdp.screenshot('multi_cluster_nodes')

      // Open 详情 on outbound_only entry-gw -> verify live ReverseRpc summary shows its instance entry-socks!
      const openedEntry = await cdp.eval(`
        const rows = Array.from(document.querySelectorAll('tr')).filter((r) => (r.innerText || '').includes('entry-gw'));
        const btn = rows[0]?.querySelector('button');
        if (!btn) return false;
        btn.click();
        return true;
      `)
      assert(openedEntry, 'Could not click 详情 on entry-gw row')
      await cdp.waitForText('运行时长')
      await cdp.waitForText('entry-socks')
      await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await sleep(250)

      // Route Resolve -> resolve egress:hk-main -> exit-hk wins + candidate table populated
      await cdp.clickButtonContaining('路由测试')
      await sleep(250)
      await cdp.eval(`
        const inp = document.querySelector('input[placeholder*="egress"]') || document.querySelector('input[type="text"]');
        if (inp) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(inp, 'egress:hk-main');
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
      `)
      await cdp.clickButtonContaining('解析目标')
      await cdp.waitForText('命中出口')
      await cdp.waitForText('exit-hk')
      await cdp.screenshot('multi_cluster_resolve')

      // Switch back to 节点 tab (exact match so we don't click topbar "本机节点") -> Ban live leaf-c1 -> verify kicked & listed in 准入控制 blacklist -> unban
      await cdp.eval(`
        const tab = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').trim() === '节点');
        if (tab) tab.click();
      `)
      await cdp.waitForText('leaf-c1')
      const banned = await cdp.eval(`
        const rows = Array.from(document.querySelectorAll('tr')).filter((r) => (r.innerText || '').includes('leaf-c1'));
        const btns = Array.from(rows[0]?.querySelectorAll('button') || []);
        const banBtn = btns.find((b) => (b.innerText || '').includes('拉黑'));
        if (!banBtn) return false;
        banBtn.click();
        return true;
      `)
      assert(banned, 'Could not find 封禁 button for leaf-c1')
      await sleep(500)

      await cdp.clickButtonContaining('准入控制')
      await cdp.waitForText(sim.peers['leaf-c1'])
      // Unban leaf-c1 cleanly
      const unbanned = await cdp.eval(`
        const pid = ${JSON.stringify(sim.peers['leaf-c1'])};
        const rows = Array.from(document.querySelectorAll('div')).filter((d) => (d.innerText || '').includes(pid) && d.querySelectorAll('button').length === 1);
        const target = rows[rows.length - 1];
        if (!target) return false;
        target.querySelector('button').click();
        return true;
      `)
      assert(unbanned, 'Could not unban leaf-c1 from admission blacklist')
      await sleep(300)
    })

    // M3: Real Tier-2 Step-Up Cross-Node Remote Takeover (seed-coord -> exit-hk -> view exit-hk-relay -> Exit)
    await test('M3 Tier-2 Step-Up Takeover: remote control exit-hk -> inspect exit-hk-relay -> exit back to local', async () => {
      await cdp.goto('/cluster')
      await cdp.waitForText('exit-hk')

      const openedExit = await cdp.eval(`
        const rows = Array.from(document.querySelectorAll('tr')).filter((r) => (r.innerText || '').includes('exit-hk'));
        const btn = rows[0]?.querySelector('button');
        if (!btn) return false;
        btn.click();
        return true;
      `)
      assert(openedExit, 'Could not open 详情 on exit-hk')
      await cdp.waitForText('远程控制')
      await cdp.clickButtonContaining('远程控制')
      await cdp.waitForText('输入目标节点令牌以接管控制')
      await cdp.eval(`
        const inp = document.querySelector('input[placeholder="目标节点令牌"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(sim.exitHkToken)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.clickButtonContaining('验证并进入')
      await cdp.waitForText('正在控制远端节点')
      await cdp.waitForText('exit-hk-relay')
      await sleep(400)
      await cdp.screenshot('multi_remote_stepup')

      // Exit remote takeover (match amber banner exact text "退出", not topbar disconnect icon) -> back to seed-coord's local services
      await cdp.eval(`
        const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').trim() === '退出');
        if (btn) btn.click();
      `)
      await cdp.waitForText('seed-split')
      // Verify the right-hand editor panel ALSO refreshed back to local seed-coord config (seed-edge -> vless-edge, not stuck on exit-hk-relay's hk-vless-in)
      await cdp.waitForText('vless-edge')
      const afterExitText = await cdp.eval(`return document.body.innerText || ''`)
      assert(!afterExitText.includes('正在控制远端节点'), 'Remote takeover banner did not dismiss after clicking 退出')
      assert(!afterExitText.includes('hk-vless-in'), 'Editor panel stayed stuck on remote exit-hk-relay config after exiting Step-Up!')
    })

    // M4: Instances ProtocolDrawer + Managed Self-Signed TLS Cert + 409 CERT_IN_USE + Save & Apply
    await test('M4 Instances ProtocolDrawer: self-signed TLS cert -> Save & Apply -> 409 CERT_IN_USE -> unbind & delete', async () => {
      await cdp.goto('/instances')
      await cdp.waitForText('seed-edge')

      // Select seed-edge instance in left rail
      await cdp.eval(`
        const btns = Array.from(document.querySelectorAll('button')).filter((b) => (b.innerText || '').includes('seed-edge'));
        if (btns[0]) btns[0].click();
      `)
      await sleep(300)
      await cdp.clickButtonContaining('入站')
      await cdp.waitForText('vless-edge')

      // Open InboundConfigDrawer for vless-edge
      await cdp.clickButtonContaining('详细配置')
      await cdp.waitForText('安全层')

      // Switch security -> tls, click 一键自签证书 -> 生成并立即关联
      await cdp.eval(`
        const sels = Array.from(document.querySelectorAll('select'));
        const secSel = sels.find((s) => Array.from(s.options).some((o) => o.value === 'tls') && Array.from(s.options).some((o) => o.value === 'reality'));
        if (secSel) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
          setter.call(secSel, 'tls');
          secSel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      `)
      await sleep(250)
      await cdp.clickButtonContaining('一键自签证书')
      await sleep(200)
      await cdp.clickButtonContaining('生成并立即关联')
      await cdp.waitForText('已生成并关联自签证书')
      await sleep(250)

      // Save drawer -> Save & Apply instance
      await cdp.clickButtonContaining('确认修改')
      await sleep(250)
      await cdp.clickButtonContaining('保存并应用')
      await cdp.waitForText('已保存并生效')
      await sleep(350)

      // Re-open vless-edge drawer -> switch to 已托管 / 路径 -> try deleting referenced cert -> expect 409 CERT_IN_USE toast
      await cdp.clickButtonContaining('详细配置')
      await cdp.waitForText('安全层')
      await cdp.clickButtonContaining('已托管 / 路径')
      await cdp.waitForText('self-example.com')

      allowExpected409 = true
      await cdp.eval(`document.querySelector('button[title="删除证书"]')?.click()`)
      await cdp.waitForText('证书正在被实例引用，无法删除')
      await sleep(250)
      allowExpected409 = false

      // Switch security back to none -> save -> apply -> re-open -> delete cert cleanly
      await cdp.eval(`
        const sels = Array.from(document.querySelectorAll('select'));
        const secSel = sels.find((s) => Array.from(s.options).some((o) => o.value === 'tls') && Array.from(s.options).some((o) => o.value === 'reality'));
        if (secSel) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
          setter.call(secSel, 'none');
          secSel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      `)
      await sleep(200)
      await cdp.clickButtonContaining('确认修改')
      await sleep(250)
      await cdp.clickButtonContaining('保存并应用')
      await cdp.waitForText('已保存并生效')
      await sleep(350)

      // Cleanly delete now-unreferenced managed cert via API & verify 200
      const delStatus = await cdp.eval(`
        const r = await fetch('/api/v1/assets/certs/self-example.com', { method: 'DELETE' });
        return r.status;
      `)
      assert(delStatus === 200, `Expected 200 deleting unreferenced cert, got ${delStatus}`)
    })

    // M5: Real Data-Plane HTTP Proxy Traffic -> Dashboard Live Telemetry
    await test('M5 Live Data-Plane Proxy Traffic -> Dashboard live non-zero telemetry', async () => {
      for (let i = 0; i < 6; i++) {
        const res = await httpGetViaProxy(sim.httpProxyAddr, sim.echoUrl)
        assert(res.status === 200 && res.body.includes('NEXXARA_ECHO_OK:'), `Proxy request ${i} failed: status=${res.status}`)
      }
      // Wait >1.2s for linkUnit's 1s monitor sync to publish updated RX/TX counters
      await sleep(1400)
      await cdp.goto('/dashboard')
      await cdp.waitForText('节点进程遥测')
      await cdp.waitForText('运行中 / 总配置数')
      const metricsOk = await cdp.eval(`
        const r = await fetch('/api/v1/instances');
        const list = await r.json();
        const split = list.find((u) => (u.path || '').includes('seed-split'));
        if (!split) return { ok: false, reason: 'no seed-split' };
        const rx = Number(split.inMonitor?.rCount || split.inMonitor?.RCount || 0) + Number(split.outMonitor?.rCount || split.outMonitor?.RCount || 0);
        const tx = Number(split.inMonitor?.wCount || split.inMonitor?.WCount || 0) + Number(split.outMonitor?.wCount || split.outMonitor?.WCount || 0);
        const body = (document.body.innerText || '').replace(/\\s+/g, ' ');
        return { ok: rx > 0 && tx > 0 && body.includes('2 / 2') && /\\d+(\\.\\d+)?\\s*(KB|MB|GB)/.test(body), rx, tx };
      `)
      assert(metricsOk.ok, `Expected non-zero live data-plane bytes on seed-split after real proxy traffic: ${JSON.stringify(metricsOk)}`)
      await cdp.screenshot('multi_dashboard_traffic')

      // Verify shared ConnectionsTable + FlowInspectorDrawer on /flows
      await cdp.goto('/flows')
      await cdp.waitForText('实时流量与路径观测')
      await cdp.waitForText('目标 / 来源地址')
      const flowDrawerOk = await cdp.eval(`
        const row = document.querySelector('tbody tr');
        if (!row) return false;
        row.click();
        return true;
      `)
      assert(flowDrawerOk, 'Expected at least 1 flow row on /flows after live proxy traffic')
      await cdp.waitForText('连接路径详情')
      await cdp.waitForText('Hop Trace')
    })

    // M6: Hub Profile Vault CRUD & Zero Secret Leakage
    await test('M6 Hub Profile Vault: create -> list without secret leakage -> delete', async () => {
      await cdp.goto('/connect')
      await cdp.waitForText('本地管理')
      const vaultCheck = await cdp.eval(`
        const secret = 'e2e-never-leak-token-9999';
        const createResp = await fetch('/_bff/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'sim-remote-hub', kind: 'node_http', baseUrl: 'https://127.0.0.1:9443', authType: 'bearer', authSecret: secret }),
        });
        const createdText = await createResp.text();
        const created = JSON.parse(createdText);
        const listText = await (await fetch('/_bff/profiles')).text();
        const delResp = await fetch('/_bff/profiles/' + encodeURIComponent(created.id), { method: 'DELETE' });
        return {
          createStatus: createResp.status,
          delStatus: delResp.status,
          leakedCreate: createdText.includes(secret),
          leakedList: listText.includes(secret),
          hasAuthSecret: Boolean(created.hasAuthSecret),
        };
      `)
      assert(
        (vaultCheck.createStatus === 200 || vaultCheck.createStatus === 201) &&
          vaultCheck.delStatus === 200 &&
          !vaultCheck.leakedCreate &&
          !vaultCheck.leakedList &&
          vaultCheck.hasAuthSecret,
        `Profile Vault security check failed: ${JSON.stringify(vaultCheck)}`,
      )
    })

    // M7: V5 Admission Multi-Select/Collapse, Allowlist Guardrail & Attached Leaves Multi-Select
    await test('M7 V5 Admission & Leaves: multi-select batch actions, allowlist guardrail import, collapse toggle', async () => {
      await cdp.goto('/cluster')
      await cdp.waitForText('leaf-c1')

      // Attached Leaves multi-select shows batch Kick & batch Ban + collapse toggle hides/shows table
      const leafChecked = await cdp.eval(`
        const rows = Array.from(document.querySelectorAll('tr')).filter((r) => (r.innerText || '').includes('leaf-c1'));
        const cb = rows[0]?.querySelector('input[type="checkbox"]');
        if (!cb) return false;
        cb.click();
        return true;
      `)
      assert(leafChecked, 'Could not check leaf-c1 checkbox in Attached Leaves')
      await cdp.waitForText('批量断开 (1)')
      await cdp.waitForText('批量拉黑 (1)')
      await cdp.clickButtonContaining('本机挂靠叶端')
      await sleep(200)
      const leavesHidden = await cdp.eval(`return !(document.body.innerText || '').includes('leaf-c1')`)
      assert(leavesHidden, 'Attached Leaves collapse did not hide leaf-c1 row')
      await cdp.clickButtonContaining('本机挂靠叶端')
      await cdp.waitForText('leaf-c1')

      // Switch to 准入控制 -> toggle allowlist (unsaved) -> anti-lockout guardrail -> import online peers -> batch remove
      await cdp.clickButtonContaining('准入控制')
      await cdp.waitForText('黑名单 (Blacklist)')
      await cdp.clickButtonContaining('allowlist')
      await cdp.waitForText('防自锁提示')
      await cdp.clickButtonContaining('导入在线节点')
      await cdp.waitForText('已导入')
      await sleep(300)

      // Add 2 dummy blacklist entries via the real Blacklist UI add-form to test form submit + multi-select batch unban
      for (const [peerId, reason] of [['e2e-bl-peer-1', 'm7 batch 1'], ['e2e-bl-peer-2', 'm7 batch 2']]) {
        await cdp.eval(`
          const cards = Array.from(document.querySelectorAll('.nx-card'));
          const bl = cards.find((c) => (c.innerText || '').includes('黑名单 (Blacklist)'));
          const form = bl?.querySelector('form');
          const inputs = form ? Array.from(form.querySelectorAll('input')) : [];
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          if (inputs[0]) { setter.call(inputs[0], ${JSON.stringify(peerId)}); inputs[0].dispatchEvent(new Event('input', { bubbles: true })); }
          if (inputs[1]) { setter.call(inputs[1], ${JSON.stringify(reason)}); inputs[1].dispatchEvent(new Event('input', { bubbles: true })); }
        `)
        await sleep(100)
        await cdp.eval(`
          const cards = Array.from(document.querySelectorAll('.nx-card'));
          const bl = cards.find((c) => (c.innerText || '').includes('黑名单 (Blacklist)'));
          const submit = bl?.querySelector('form button[type="submit"]');
          if (submit) submit.click();
        `)
        await cdp.waitForText(peerId)
      }

      // Select all in Blacklist -> click 批量撤销拉黑 (2)
      await cdp.eval(`
        const cards = Array.from(document.querySelectorAll('.nx-card'));
        const bl = cards.find((c) => (c.innerText || '').includes('黑名单 (Blacklist)'));
        const selAll = bl?.querySelector('label input[type="checkbox"]');
        if (selAll) selAll.click();
      `)
      await cdp.waitForText('批量撤销拉黑 (2)')
      await cdp.clickButtonContaining('批量撤销拉黑 (2)')
      await cdp.waitForText('黑名单为空')

      // Select all in Whitelist -> click 批量移出
      await cdp.eval(`
        const cards = Array.from(document.querySelectorAll('.nx-card'));
        const wl = cards.find((c) => (c.innerText || '').includes('白名单 (Whitelist)'));
        const selAll = wl?.querySelector('label input[type="checkbox"]');
        if (selAll) selAll.click();
      `)
      await cdp.waitForText('批量移出 (')
      await cdp.clickButtonContaining('批量移出 (')
      await cdp.waitForText('白名单为空')

      // Collapse & expand Blacklist card
      await cdp.clickButtonContaining('黑名单 (Blacklist)')
      await sleep(150)
      const blCollapsed = await cdp.eval(`return !(document.body.innerText || '').includes('黑名单为空')`)
      assert(blCollapsed, 'Blacklist card collapse did not hide body')
      await cdp.clickButtonContaining('黑名单 (Blacklist)')
      await cdp.waitForText('黑名单为空')
    })

    // M8: V5 L4 On-Demand Summary + Server-Enforced nxs1.* Step-Up Revoke -> Auto-Lock Banner -> Inline Re-Unlock
    await test('M8 V5 L4 Summary & Server-Enforced Step-Up: nxs1.* token, server revoke -> auto-lock -> inline re-unlock', async () => {
      capturedTargetAuth = ''
      await cdp.goto('/topology?mode=mesh')
      await cdp.waitForText('exit-hk')
      await cdp.waitForText('本机 (')

      // Click exit-hk on canvas -> verify on-demand Tier-1 summary loads without Step-Up
      const exitRect = await cdp.getNodeRectByText('exit-hk')
      await cdp.mouseClick(exitRect.cx, exitRect.cy)
      await cdp.waitForText('实时只读摘要')
      await cdp.waitForText('exit-hk-relay.yaml')

      // Step-Up from L4 Inspector using short token (hk123) -> exchanges for short-lived nxs1.* token
      await cdp.clickButtonContaining('接管并进入节点结构')
      await cdp.waitForText('验证目标节点凭据并进入结构')
      await cdp.eval(`
        const inp = document.querySelector('input[placeholder="目标节点 Bearer Token"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(sim.exitHkToken)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.clickButtonContaining('验证并进入')
      await cdp.waitForText('正在控制远端节点')
      await cdp.waitForText('exit-hk-relay')
      await sleep(300)
      assert(capturedTargetAuth.startsWith('Bearer nxs1.'), `Expected exchanged Bearer nxs1.* token, got "${capturedTargetAuth}"`)

      // Revoke the active nxs1.* session server-side -> next API call returns 401 STEP_UP_AUTH_INVALID -> UI auto-locks with re-unlock strip
      allowExpected401StepUp = true
      const revokeStatus = await cdp.eval(`
        const r = await fetch('/api/v1/cluster/nodes/' + encodeURIComponent(${JSON.stringify(sim.peers['exit-hk'])}) + '/proxy/auth/logout', {
          method: 'POST',
          headers: { 'X-Target-Authorization': ${JSON.stringify(capturedTargetAuth)} },
        });
        return r.status;
      `)
      assert(revokeStatus === 200 || revokeStatus === 204, `Expected 200/204 from /proxy/auth/logout, got ${revokeStatus}`)

      // Trigger a proxied request via Reload button -> server rejects revoked token -> auto-lock strip appears
      await cdp.eval(`
        const btn = document.querySelector('button[title="重载"]');
        if (btn) btn.click();
      `)
      await cdp.waitForText('临时提权已超时锁定')
      await cdp.waitForText('重新解锁')
      allowExpected401StepUp = false

      // Re-unlock inline with hk123 -> seamlessly resumes controlling exit-hk
      await cdp.clickButtonContaining('重新解锁')
      await sleep(150)
      await cdp.eval(`
        const inp = document.querySelector('input[placeholder="目标节点令牌"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(sim.exitHkToken)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.eval(`
        const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').trim() === '解锁');
        if (btn) btn.click();
      `)
      await cdp.waitForText('正在控制远端节点')
      await cdp.waitForText('exit-hk-relay')

      // Exit cleanly back to local
      await cdp.eval(`
        const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').trim() === '退出');
        if (btn) btn.click();
      `)
      await cdp.waitForText('seed-split')
    })

    // M9: Global Header Node/Peer Quick Switcher (in-place Step-Up on /flows) + /cluster?tab=config Deep-Link + /ops render
    await test('M9 Header Context Switcher in-place Step-Up + Cluster deep-link + Ops workspace', async () => {
      await cdp.goto('/flows')
      await cdp.waitForText('实时流量与路径观测')
      await cdp.eval(`
        const sw = document.querySelector('[data-tour="node-switcher"]');
        if (!sw) throw new Error('node-switcher not found');
        sw.click();
      `)
      await cdp.waitForText('集群在线对端')
      await cdp.waitForText('exit-hk')
      await cdp.eval(`
        const btns = Array.from(document.querySelectorAll('button'));
        const peerBtn = btns.find((b) => (b.innerText || '').includes('exit-hk') && (b.innerText || '').includes('member'));
        if (!peerBtn) throw new Error('exit-hk peer item not found in header switcher');
        peerBtn.click();
      `)
      await cdp.waitForText('Step-Up 验证 · exit-hk')
      await cdp.eval(`
        const inp = document.querySelector('input[placeholder="目标节点令牌"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(sim.exitHkToken)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.eval(`
        const btns = Array.from(document.querySelectorAll('button'));
        const go = btns.find((b) => (b.innerText || '').trim() === '接管');
        if (!go) throw new Error('Header switcher Step-Up submit button not found');
        go.click();
      `)
      await cdp.waitForText('正在控制远端节点')
      const stayedOnFlows = await cdp.eval(`return window.location.pathname === '/flows'`)
      assert(stayedOnFlows, 'Expected header Step-Up takeover to preserve current route (/flows)')

      // Return via header switcher
      await cdp.eval(`document.querySelector('[data-tour="node-switcher"]')?.click()`)
      await cdp.waitForText('返回主控')
      await cdp.clickButtonContaining('返回主控')
      await sleep(250)

      // Deep-link to /cluster?tab=config
      await cdp.goto('/cluster?tab=config')
      await cdp.waitForText('运行时动态配置（保存即热生效）')
      await cdp.waitForText('反向控制链路冗余')

      // Verify /ops standalone workspace renders cleanly
      await cdp.goto('/ops')
      await cdp.waitForText('SSH 运维模式')
      await cdp.waitForText('已保存运维主机')
    })

    // M10: Structured Node & Instance Logs (/logs + Step-Up proxied afterSeq snapshots + Instances Logs tab)
    await test('M10 Structured Logs (/logs live NDJSON, Step-Up remote snapshots, Instances Logs tab)', async () => {
      await cdp.goto('/logs')
      await cdp.waitForText('结构化运行日志')
      await cdp.waitForText('实时流 (NDJSON)')
      await cdp.waitForText('环形缓存')

      // Switch to exit-hk in-place via Header Context Switcher -> remote logs should use incremental afterSeq poll without 501!
      await cdp.eval(`document.querySelector('[data-tour="node-switcher"]')?.click()`)
      await cdp.waitForText('集群在线对端')
      await cdp.waitForText('exit-hk')
      await cdp.eval(`
        const btns = Array.from(document.querySelectorAll('button'));
        const peerBtn = btns.find((b) => (b.innerText || '').includes('exit-hk') && (b.innerText || '').includes('member'));
        if (!peerBtn) throw new Error('exit-hk peer item not found in header switcher');
        peerBtn.click();
      `)
      await cdp.waitForText('Step-Up 验证 · exit-hk')
      await cdp.eval(`
        const inp = document.querySelector('input[placeholder="目标节点令牌"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(sim.exitHkToken)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.eval(`
        const btns = Array.from(document.querySelectorAll('button'));
        const go = btns.find((b) => (b.innerText || '').trim() === '接管');
        if (!go) throw new Error('Header switcher Step-Up submit button not found');
        go.click();
      `)
      await cdp.waitForText('正在控制远端节点')
      await cdp.waitForText('增量轮询 (afterSeq)')
      await cdp.waitForText('环形缓存')

      // Exit Step-Up back to local node and verify Instances -> Logs tab uses StructuredLogViewer
      await cdp.eval(`document.querySelector('[data-tour="node-switcher"]')?.click()`)
      await cdp.waitForText('返回主控')
      await cdp.clickButtonContaining('返回主控')
      await sleep(250)

      await cdp.goto('/instances')
      await cdp.waitForText('seed-edge')
      await cdp.eval(`
        const tabBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').trim() === '日志');
        if (!tabBtn) throw new Error('Instances Logs tab button not found');
        tabBtn.click();
      `)
      await cdp.waitForText('实时流 (NDJSON)')
      await cdp.waitForText('环形缓存')
    })

    console.log(`\nALL ${passed}/10 MULTI-NODE & FULL-FLOW BROWSER E2E SCENARIOS PASSED (0 console errors, 0 unexpected HTTP errors)`)
  } finally {
    cdp.close()
    cleanup()
  }
  process.exit(0)
}

run().catch((err) => {
  console.error('\n[MULTI-NODE E2E FAILED]', err.message)
  process.exit(1)
})
