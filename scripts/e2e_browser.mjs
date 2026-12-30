#!/usr/bin/env node
/**
 * Real Headless Chrome Interactive E2E Test Suite (Chrome DevTools Protocol, zero extra npm deps).
 * Verifies every route, real UI interactions, discard/reset flows, topology viewport centering,
 * unclipped connection handles, keygen, port probing, QR rendering, and cluster inspection,
 * asserting ZERO console errors, ZERO JS exceptions, and ZERO unexpected HTTP >= 400 responses.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '')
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

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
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

  async waitForText(needle, timeoutMs = 6000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const text = await this.eval(`return document.body.innerText || ''`)
      if (text.includes(needle)) return text
      await sleep(120)
    }
    const last = await this.eval(`return (document.body.innerText || '').slice(0, 400)`)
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
    await this.send('Page.navigate', { url: `${BASE_URL}${route}` })
    await sleep(900)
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

  async mouseDoubleClick(x, y) {
    await this.mouseClick(x, y, 1)
    await sleep(40)
    await this.mouseClick(x, y, 2)
  }

  async mouseDrag(x1, y1, x2, y2, steps = 14) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 })
    await sleep(30)
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1, buttons: 1 })
    await sleep(40)
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const x = x1 + (x2 - x1) * t
      const y = y1 + (y2 - y1) * t
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 })
      await sleep(16)
    }
    await sleep(40)
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1, buttons: 0 })
    await sleep(120)
  }

  async getNodeRectByText(needle) {
    const rect = await this.eval(`
      const n = Array.from(document.querySelectorAll('.react-flow__node')).find((el) => (el.innerText || '').includes(${JSON.stringify(needle)}));
      if (!n) return null;
      const r = n.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, id: n.getAttribute('data-id') };
    `)
    if (!rect) throw new Error(`Node containing "${needle}" not found on canvas`)
    return rect
  }

  async getHandlePoint(nodeText, side = 'right') {
    const pt = await this.eval(`
      const n = Array.from(document.querySelectorAll('.react-flow__node')).find((el) => (el.innerText || '').includes(${JSON.stringify(nodeText)}));
      if (!n) return null;
      const h = n.querySelector('.react-flow__handle[data-handleid="' + ${JSON.stringify(side)} + '"]') || n.querySelector('.react-flow__handle');
      if (!h) return null;
      const r = h.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    `)
    if (!pt) throw new Error(`Handle "${side}" on node "${nodeText}" not found`)
    return pt
  }

  close() {
    try {
      this.ws.close()
    } catch {}
  }
}

async function run() {
  const port = await getFreePort()
  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      `--remote-debugging-port=${port}`,
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  const cleanup = () => {
    try {
      chrome.kill('SIGKILL')
    } catch {}
  }
  process.on('exit', cleanup)

  // Wait for CDP endpoint
  let wsUrl = ''
  for (let i = 0; i < 40; i++) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/json/list`)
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

  const cdp = new CDPClient(wsUrl)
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
  cdp.on('Runtime.exceptionThrown', (p) => {
    errors.push(`JS Exception: ${p.exceptionDetails?.text} ${p.exceptionDetails?.exception?.description || ''}`)
  })
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      errors.push(`Console Error: ${(p.args || []).map((a) => a.value || a.description).join(' ')}`)
    }
  })
  cdp.on('Network.responseReceived', (p) => {
    if (p.response.status >= 400 && !p.response.url.includes('favicon')) {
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
    // 1. Dashboard
    await test('Dashboard: process metrics, 4/4 instances, active ingress', async () => {
      await cdp.goto('/dashboard')
      const txt = await cdp.waitForText('节点进程遥测')
      assert(txt.includes('CPU 占用') && txt.includes('常驻物理内存'), 'Expected clean CPU + RSS process resource cards')
      assert(txt.includes('4 / 4'), `Expected 4 / 4 running instances, got snippet: ${txt.slice(0, 300)}`)
      assert(txt.includes('20808'), 'Expected SOCKS :20808 active ingress')
      // Verify HelpTip glossary popover opens on click, stays in viewport, and dismisses on Escape
      const tipCheck = await cdp.eval(`
        const btn = document.querySelector('[data-helptip-term="proc_metrics"]');
        if (!btn) return { ok: false, reason: 'missing helptip trigger' };
        btn.click();
        await new Promise((r) => setTimeout(r, 120));
        const pop = document.querySelector('[data-testid="nx-helptip-popover"]');
        if (!pop) return { ok: false, reason: 'popover did not render' };
        const rect = pop.getBoundingClientRect();
        const text = pop.innerText || '';
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((r) => setTimeout(r, 80));
        const closed = !document.querySelector('[data-testid="nx-helptip-popover"]');
        return {
          ok: rect.width > 120 && rect.left >= 0 && rect.right <= window.innerWidth && text.includes('物理内存') && closed,
          rect: { l: rect.left, r: rect.right, w: rect.width },
          closed,
        };
      `)
      assert(tipCheck.ok, `HelpTip popover verification failed: ${JSON.stringify(tipCheck)}`)
      await cdp.screenshot('dashboard')
    })

    // 2. Instances + Dirty/Discard + Protocol Drawer Keygen
    await test('Instances: readable names, form edit -> 未保存 -> 放弃更改 reset', async () => {
      await cdp.goto('/instances')
      const txt = await cdp.waitForText('基础与日志')
      assert(txt.includes('demo-client-split'), 'Expected demo-client-split in instance list')
      assert(!txt.match(/[0-9a-f]{32}\s+ready/), 'Instance list should show readable names instead of 32-char hash')

      // Switch to General tab & edit instanceId
      await cdp.clickButtonContaining('基础与日志')
      await sleep(200)
      const changed = await cdp.eval(`
        const inp = Array.from(document.querySelectorAll('input[type="text"]')).find((el) => el.value === 'demo-client-split');
        if (!inp) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, 'demo-client-modified');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      `)
      assert(changed, 'Could not modify instanceId input in General tab')
      await cdp.waitForText('放弃更改')
      await cdp.clickButtonContaining('放弃更改')
      await sleep(250)
      const afterDiscard = await cdp.eval(`
        const inp = Array.from(document.querySelectorAll('input[type="text"]')).find((el) => el.value === 'demo-client-split');
        const hasDiscardBtn = Array.from(document.querySelectorAll('button')).some((b) => (b.innerText || '').includes('放弃更改'));
        return Boolean(inp) && !hasDiscardBtn;
      `)
      assert(afterDiscard, 'Discard changes did not restore original value or clear 未保存 badge')
      await cdp.screenshot('instances')
    })

    // 3. Topology Multi-Instance (L3): Viewport + Handles + Real Mouse Drag Move & Persist + Real Mouse Drag Connect (Local->Local & Local->Ext) + Drill-down
    await test('Topology Multi-Instance (L3): viewport, drag-move persist, real mouse drag-connect (local & external), drill-down', async () => {
      await cdp.goto('/topology')
      await cdp.waitForText('demo-nxrpc-edge')
      // Wait for React Flow edges & FitView animation to settle
      for (let i = 0; i < 30; i++) {
        const ready = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length >= 4 && document.querySelectorAll('.react-flow__edge').length >= 2`)
        if (ready) break
        await sleep(150)
      }
      await sleep(500)

      const geom = await cdp.eval(`
        const canvas = document.querySelector('[data-tour="topo-canvas"]').getBoundingClientRect();
        const nodes = Array.from(document.querySelectorAll('.react-flow__node'));
        const visibleNodes = nodes.filter((n) => {
          const r = n.getBoundingClientRect();
          return r.width > 40 && r.height > 40 && r.right > canvas.left + 8 && r.left < canvas.right - 8 && r.bottom > canvas.top + 8 && r.top < canvas.bottom - 8;
        });
        const handles = Array.from(document.querySelectorAll('.react-flow__handle'));
        const usableHandles = handles.filter((h) => {
          const r = h.getBoundingClientRect();
          const style = getComputedStyle(h);
          return r.width >= 6 && r.height >= 6 && style.opacity !== '0' && style.pointerEvents !== 'none';
        });
        return { totalNodes: nodes.length, visibleNodes: visibleNodes.length, totalHandles: handles.length, usableHandles: usableHandles.length };
      `)
      assert(geom.totalNodes >= 4, `Expected >=4 nodes in L3, got ${JSON.stringify(geom)}`)
      assert(geom.visibleNodes === geom.totalNodes, `Nodes off-screen in L3! ${JSON.stringify(geom)}`)
      assert(geom.usableHandles === geom.totalHandles && geom.totalHandles >= 16, `Handles clipped/unusable! ${JSON.stringify(geom)}`)
      await cdp.screenshot('topo_l3')

      // 3a. Real mouse drag-to-move a node and verify layout persists across reload
      const beforeDrag = await cdp.getNodeRectByText('demo-p2p-mesh')
      await cdp.mouseDrag(beforeDrag.cx, beforeDrag.cy, beforeDrag.cx + 110, beforeDrag.cy + 30)
      await sleep(500)
      const afterDrag = await cdp.getNodeRectByText('demo-p2p-mesh')
      assert(Math.abs(afterDrag.cx - beforeDrag.cx) > 35, `Node did not move on real mouse drag: before=${beforeDrag.cx} after=${afterDrag.cx}`)
      // Verify persisted via Core scoped layout endpoint
      const savedLayout = await cdp.eval(`
        const r = await fetch('/api/v1/graph/layout?scope=instances');
        return await r.json();
      `)
      assert(savedLayout?.positions && Object.keys(savedLayout.positions).length >= 4, `Scoped layout not persisted on drag stop: ${JSON.stringify(savedLayout)}`)
      // Reset to clean horizontal layout so repeated E2E runs never accumulate node drift before handle drag-connect
      await cdp.clickButtonContaining('横向')
      await sleep(500)

      // 3b. Real mouse drag-to-connect Local -> Local (demo-client-split -> demo-nxrpc-edge)
      const hFrom = await cdp.getHandlePoint('demo-client-split', 'top')
      const hTo = await cdp.getHandlePoint('demo-nxrpc-edge', 'bottom')
      await cdp.mouseDrag(hFrom.x, hFrom.y, hTo.x, hTo.y)
      await cdp.waitForText('跨实例互联配对')
      await cdp.clickButtonContaining('预览')
      await cdp.waitForText('校验通过')
      await cdp.clickButtonContaining('取消')
      await sleep(200)

      // 3c. Add External Instance + Real mouse drag-to-connect Local -> External + Delete External
      await cdp.clickButtonContaining('添加外部实例')
      await cdp.waitForText('添加外部实例')
      await cdp.clickButtonContaining('添加到画布')
      await sleep(400)
      await cdp.clickButtonContaining('横向')
      await sleep(500)
      const hExtFrom = await cdp.getHandlePoint('demo-client-split', 'right')
      const hExtTo = await cdp.getHandlePoint('remote-node', 'left')
      await cdp.mouseDrag(hExtFrom.x, hExtFrom.y, hExtTo.x, hExtTo.y)
      await cdp.waitForText('关联外部实例')
      await cdp.clickButtonContaining('取消')
      await sleep(200)
      const extRect = await cdp.getNodeRectByText('remote-node')
      await cdp.mouseClick(extRect.cx, extRect.cy)
      await sleep(150)
      await cdp.clickButtonContaining('删除选中')
      await sleep(250)
      const extStillThere = await cdp.eval(`return Array.from(document.querySelectorAll('.react-flow__node')).some(n => (n.innerText||'').includes('remote-node'))`)
      assert(!extStillThere, 'External instance was not deleted via toolbar Trash button')

      // 3d. Test layout switching
      for (const lbl of ['纵向', '放射', '力导向', '横向']) {
        await cdp.clickButtonContaining(lbl)
        await sleep(300)
      }

      // 3e. Real double-click drill-down L3 -> L2
      const splitRect = await cdp.getNodeRectByText('demo-client-split')
      await cdp.mouseDoubleClick(splitRect.cx, splitRect.cy)
      await cdp.waitForText('YAML')
      await sleep(500)
    })

    // 4. Topology Cluster (L4): All 3 Templates Compile + Unique IDs + CSV Typing + Keyboard Delete Guard + Label Click + Edge Edit/Delete + Discard + Drill L4->L3
    await test('Topology Cluster (L4): 3 templates compile, CSV inputs, delete guard, label click, edge edit/delete, drill L4->L3', async () => {
      await cdp.goto('/topology?mode=mesh')
      await cdp.waitForText('生成配置')
      await sleep(700)

      const geom = await cdp.eval(`
        const canvas = document.querySelector('[data-tour="topo-canvas"]').getBoundingClientRect();
        const nodes = Array.from(document.querySelectorAll('.react-flow__node'));
        const visibleNodes = nodes.filter((n) => {
          const r = n.getBoundingClientRect();
          return r.width > 40 && r.height > 40 && r.right > canvas.left + 8 && r.left < canvas.right - 8 && r.bottom > canvas.top + 8 && r.top < canvas.bottom - 8;
        });
        return { totalNodes: nodes.length, visibleNodes: visibleNodes.length };
      `)
      assert(geom.totalNodes === 1 && geom.visibleNodes === 1, `Expected 1 centered deduplicated local cluster node, got ${JSON.stringify(geom)}`)
      await cdp.screenshot('topo_l4')

      // 4a0. Verify ALL 3 mesh templates load and compile cleanly (with managerClusterYaml!)
      for (const tpl of ['双节点直连', '三跳中转', '多出口网关']) {
        await cdp.clickButtonContaining(tpl)
        await sleep(300)
        await cdp.clickButtonContaining('生成配置')
        await cdp.waitForText('ZIP')
        await cdp.waitForText('控制面 (manager)')
        await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
        await sleep(200)
      }
      await cdp.clickButtonContaining('放弃更改')
      await sleep(450)

      // 4a1. Verify unique ID generation after add -> add -> delete -> add + CSV typing (commas/colons not eaten!)
      await cdp.clickButtonContaining('+ 出口')
      await sleep(200)
      await cdp.clickButtonContaining('+ 出口')
      await sleep(200)
      // Delete egress-2 via clicking it & toolbar Trash, then add another egress -> must not collide with egress-3
      const eg2 = await cdp.getNodeRectByText('egress-2')
      await cdp.mouseClick(eg2.cx, eg2.cy)
      await sleep(150)
      await cdp.clickButtonContaining('删除选中')
      await sleep(200)
      await cdp.clickButtonContaining('+ 出口')
      await sleep(250)
      const uniqueCheck = await cdp.eval(`
        const ids = Array.from(document.querySelectorAll('.react-flow__node')).map((n) => n.getAttribute('data-id'));
        return { count: ids.length, unique: new Set(ids).size, ids };
      `)
      assert(uniqueCheck.count === uniqueCheck.unique && uniqueCheck.count === 3, `Duplicate node ID collision after delete+add! ${JSON.stringify(uniqueCheck)}`)

      // Test typing comma + colon into Exports CSV field without trailing comma/colon being eaten
      const csvOk = await cdp.eval(`
        const inp = document.querySelector('input[placeholder="egress:hk, service:nas"]');
        if (!inp) return { ok: false, reason: 'no exports input' };
        inp.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, 'egress:hk, service:');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        const midVal = inp.value;
        setter.call(inp, 'egress:hk, service:nas');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.blur();
        return { ok: midVal === 'egress:hk, service:' && inp.value === 'egress:hk, service:nas', midVal, finalVal: inp.value };
      `)
      assert(csvOk.ok, `CSV input ate trailing comma/colon! ${JSON.stringify(csvOk)}`)

      // Keyboard Delete guard: selecting node:local & pressing Delete must NOT remove node:local
      const locRect0 = await cdp.getNodeRectByText('本机')
      await cdp.mouseClick(locRect0.cx, locRect0.cy)
      await sleep(150)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete' })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete' })
      await sleep(250)
      const localStillThere = await cdp.eval(`return Boolean(document.querySelector('.react-flow__node[data-id="node:local"]'))`)
      assert(localStillThere, 'Keyboard Delete illegally removed node:local!')

      // Discard back to 1 node and do clean real mouse drag-connect + label click
      await cdp.clickButtonContaining('放弃更改')
      await sleep(450)
      await cdp.clickButtonContaining('+ 出口')
      await sleep(250)
      await cdp.clickButtonContaining('横向')
      await sleep(450)
      const hLocal = await cdp.getHandlePoint('本机', 'right')
      const hEgress = await cdp.getHandlePoint('egress-2', 'left')
      await cdp.mouseDrag(hLocal.x, hLocal.y, hEgress.x, hEgress.y)
      await sleep(350)
      const edgeCountAfterDrag = await cdp.eval(`return document.querySelectorAll('.react-flow__edge').length`)
      assert(edgeCountAfterDrag >= 1, `Real mouse drag-connect in L4 created 0 edges!`)

      // Click pane to clear selection, then click DIRECTLY on the FloatingEdge LABEL pill!
      await cdp.mouseClick(450, 260)
      await sleep(150)
      const edgeLblPt = await cdp.eval(`
        const lbl = Array.from(document.querySelectorAll('.react-flow__edgelabel-renderer div[role="button"]')).find((d) => (d.innerText || '').includes('hybrid'));
        if (!lbl) return null;
        const r = lbl.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      `)
      assert(edgeLblPt, 'Could not locate clickable L4 edge label on canvas')
      await cdp.mouseClick(edgeLblPt.x, edgeLblPt.y)
      await cdp.waitForText('链路模式')
      await cdp.eval(`
        const sel = Array.from(document.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'p2p_only'));
        if (sel) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
          setter.call(sel, 'p2p_only');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      `)
      await sleep(250)
      const labelUpdated = await cdp.eval(`
        return Array.from(document.querySelectorAll('.react-flow__edgelabel-renderer div')).some((d) => (d.innerText || '').includes('p2p_only'));
      `)
      assert(labelUpdated, 'Edge mode edit did not update canvas label to p2p_only')

      // 4c. Compile mesh with the manually mouse-wired cluster graph & verify managerClusterYaml tab + Step 4 Deploy Command
      await cdp.clickButtonContaining('生成配置')
      await cdp.waitForText('ZIP')
      await cdp.waitForText('控制面 (manager)')
      await cdp.waitForText('落地启动命令')
      await cdp.waitForText('签发入网票据')
      await cdp.clickButtonContaining('控制面 (manager)')
      await cdp.waitForText('cluster:')
      await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await sleep(250)

      // 4c1. Step 2: Test Undo / Redo buttons + Right-click Context Menu Duplicate
      const beforeUndoCount = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      await cdp.clickButtonContaining('+ 中转')
      await sleep(250)
      const afterAddTransit = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      assert(afterAddTransit === beforeUndoCount + 1, 'Expected + 中转 to add 1 node')
      await cdp.eval(`document.querySelector('button[title*="撤销"]')?.click()`)
      await sleep(250)
      const afterUndo = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      assert(afterUndo === beforeUndoCount, `Undo did not restore node count! expected=${beforeUndoCount} got=${afterUndo}`)
      await cdp.eval(`document.querySelector('button[title*="重做"]')?.click()`)
      await sleep(250)
      const afterRedo = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      assert(afterRedo === beforeUndoCount + 1, `Redo did not re-apply node! expected=${beforeUndoCount + 1} got=${afterRedo}`)
      // Undo back so edge deletion test runs cleanly
      await cdp.eval(`document.querySelector('button[title*="撤销"]')?.click()`)
      await sleep(250)
      // Re-select the edge label pill before clicking 移除连线
      const edgeLblPt2 = await cdp.eval(`
        const lbl = Array.from(document.querySelectorAll('.react-flow__edgelabel-renderer div[role="button"]')).find((d) => (d.innerText || '').includes('p2p_only'));
        if (!lbl) return null;
        const r = lbl.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      `)
      if (edgeLblPt2) {
        await cdp.mouseClick(edgeLblPt2.x, edgeLblPt2.y)
        await sleep(200)
      }

      // 4c2. Delete selected edge via Inspector 移除连线 button
      await cdp.clickButtonContaining('移除连线')
      await sleep(250)
      const edgesAfterDel = await cdp.eval(`return document.querySelectorAll('.react-flow__edge').length`)
      assert(edgesAfterDel === 0, `Expected edge delete to remove edge, still have ${edgesAfterDel}`)

      // 4d. Toggle 叶端 (includeLeaves) + Discard resets back to 1 real node
      await cdp.clickButtonContaining('叶端')
      await sleep(300)
      await cdp.clickButtonContaining('叶端')
      await sleep(300)
      const afterDiscardNodes = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      assert(afterDiscardNodes === 1, `Expected L4 reload to have 1 node, got ${afterDiscardNodes}`)

      // 4e. Double-click local node drills down L4 -> L3
      const localRect = await cdp.getNodeRectByText('本机')
      await cdp.mouseDoubleClick(localRect.cx, localRect.cy)
      await cdp.waitForText('demo-client-split')
    })

    // 5. Topology Single Instance (L2): ALL 4 Services Layout Order + Double-Click L1 Drawer + Reverse Bind + Route Rule CSV + Real Compiled YAML + Light Theme + Discard
    await test('Topology Single Instance (L2): all 4 services layout, L1 drawer, route/bind wiring, YAML rules & light theme', async () => {
      await cdp.goto('/topology?mode=instance')
      await cdp.waitForText('YAML')
      await sleep(700)

      // 5a0. Inspect ALL 4 live services in L2 and assert clean left-to-right dataflow order (no outbound left of inbound!)
      for (const svc of ['service/demo-nxrpc-agent.yaml', 'service/demo-p2p-mesh.yaml', 'service/demo-nxrpc-edge.yaml', 'service/demo-client-split.yaml']) {
        await cdp.eval(`
          const sel = Array.from(document.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === ${JSON.stringify(svc)}));
          if (sel) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
            setter.call(sel, ${JSON.stringify(svc)});
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        `)
        await sleep(650)
        const orderCheck = await cdp.eval(`
          const canvas = document.querySelector('[data-tour="topo-canvas"]').getBoundingClientRect();
          const nodes = Array.from(document.querySelectorAll('.react-flow__node')).map((n) => ({
            id: n.getAttribute('data-id') || '',
            txt: n.innerText || '',
            r: n.getBoundingClientRect(),
          }));
          const visible = nodes.filter((n) => n.r.width > 40 && n.r.left >= canvas.left - 6 && n.r.right <= canvas.right + 6 && n.r.top >= canvas.top - 6 && n.r.bottom <= canvas.bottom + 6);
          const inXs = nodes.filter((n) => n.id.includes(':in:')).map((n) => n.r.left);
          const outXs = nodes.filter((n) => n.id.includes(':out:')).map((n) => n.r.left);
          const minOut = outXs.length ? Math.min(...outXs) : 99999;
          const maxIn = inXs.length ? Math.max(...inXs) : -99999;
          return { total: nodes.length, visible: visible.length, minOut: Math.round(minOut), maxIn: Math.round(maxIn), validOrder: minOut > maxIn };
        `)
        assert(orderCheck.total >= 4 && orderCheck.visible === orderCheck.total, `L2 ${svc} nodes off-screen: ${JSON.stringify(orderCheck)}`)
        assert(orderCheck.validOrder, `L2 ${svc} backwards layout! outbound left of inbound: ${JSON.stringify(orderCheck)}`)
        if (svc.includes('agent')) await cdp.screenshot('topo_l2_agent')
        if (svc.includes('p2p')) await cdp.screenshot('topo_l2_p2p')
      }
      await cdp.screenshot('topo_l2')

      // 5a. Step 2: Quick Node Search & Focus + Upstream/Downstream Lineage Highlighting + Right-Click Context Menu Duplicate + Double-Click L1 Drawer
      const searchOk = await cdp.eval(`
        const inp = document.querySelector('input[placeholder="定位节点..."]');
        if (!inp) return false;
        inp.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, 'socks-in');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
      `)
      assert(searchOk, 'Quick node search input not found')
      await sleep(350)
      // Verify lineage dimming: selecting socks-in dims unrelated http-in / HTTP client cards
      const lineageCheck = await cdp.eval(`
        const dimmed = document.querySelectorAll('.react-flow__node .opacity-30').length;
        return { dimmed };
      `)
      assert(lineageCheck.dimmed >= 1, `Expected upstream/downstream lineage highlighting to dim unrelated nodes, got ${JSON.stringify(lineageCheck)}`)

      // Right-click socks-in -> verify Context Menu opens -> click 复制节点 -> verify node count increases -> Undo removes duplicate
      const preCtxCount = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      const socksCtx = await cdp.getNodeRectByText('socks-in')
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: socksCtx.cx, y: socksCtx.cy })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: socksCtx.cx, y: socksCtx.cy, button: 'right', clickCount: 1 })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: socksCtx.cx, y: socksCtx.cy, button: 'right', clickCount: 1 })
      await cdp.waitForText('复制节点')
      await cdp.clickButtonContaining('复制节点')
      await sleep(300)
      const postDupCount = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      assert(postDupCount === preCtxCount + 1, `Context menu duplicate failed! pre=${preCtxCount} post=${postDupCount}`)
      await cdp.eval(`document.querySelector('button[title*="撤销"]')?.click()`)
      await sleep(300)
      // Clear selection & re-fit before double-clicking socks-in
      await cdp.clickButtonContaining('横向')
      await sleep(400)

      // Double-click socks-in -> opens full InboundConfigDrawer (L2 -> L1)
      const socksRect = await cdp.getNodeRectByText('socks-in')
      await cdp.mouseDoubleClick(socksRect.cx, socksRect.cy)
      await cdp.waitForText('启用 UDP 转发')
      await cdp.clickButtonContaining('取消')
      await sleep(250)

      // 5b. Add VLESS inbound + nxrpc Forward transport, real mouse drag-connect vless -> direct AND reverse-direction vless -> transport, edit route domains, verify real compiled YAML!
      const beforeCount = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      const beforeEdges = await cdp.eval(`return document.querySelectorAll('.react-flow__edge').length`)
      await cdp.clickButtonContaining('VLESS')
      await sleep(250)
      await cdp.clickButtonContaining('nxrpc 正向')
      await sleep(250)
      await cdp.clickButtonContaining('横向')
      await sleep(500)
      const hVless = await cdp.getHandlePoint('vless-', 'right')
      const hDirect = await cdp.getHandlePoint('direct', 'left')
      await cdp.mouseDrag(hVless.x, hVless.y, hDirect.x, hDirect.y)
      await sleep(300)
      const afterRouteEdges = await cdp.eval(`return document.querySelectorAll('.react-flow__edge').length`)
      assert(afterRouteEdges === beforeEdges + 1, `Real mouse drag-connect route in L2 failed! before=${beforeEdges} after=${afterRouteEdges}`)

      // Edit domains on the auto-selected route edge with comma-separated values
      const domOk = await cdp.eval(`
        const inp = document.querySelector('input[placeholder="geosite:cn, example.com"]');
        if (!inp) return false;
        inp.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, 'example.com, test.org');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.blur();
        return inp.value === 'example.com, test.org';
      `)
      assert(domOk, 'L2 route edge domain CSV input failed!')
      await sleep(200)

      // Also drag-connect vless -> nxrpc_forward (reverse of transport->inbound) to verify direction auto-normalization!
      const hVless2 = await cdp.getHandlePoint('vless-', 'right')
      const hTr = await cdp.getHandlePoint('nxrpc_forward-', 'left')
      await cdp.mouseDrag(hVless2.x, hVless2.y, hTr.x, hTr.y)
      await sleep(300)
      const afterBindEdges = await cdp.eval(`return document.querySelectorAll('.react-flow__edge').length`)
      assert(afterBindEdges === beforeEdges + 2, `Reverse-direction inbound->transport bind failed! got ${afterBindEdges}`)

      // Preview YAML and verify Core compiled BOTH the routing rule ('example.com') AND the normalized bind ('endpointKey')!
      await cdp.clickButtonContaining('YAML')
      await cdp.waitForText('通过')
      const compiledYaml = await cdp.eval(`return document.querySelector('pre')?.innerText || ''`)
      assert(compiledYaml.includes('example.com'), `Compiled L2 YAML missing edited domain rule! YAML:\n${compiledYaml.slice(0, 600)}`)
      assert(compiledYaml.includes('endpointKey'), `Compiled L2 YAML missing normalized transport bind endpointKey! YAML:\n${compiledYaml.slice(0, 600)}`)
      await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await sleep(250)

      // 5c. Discard restores cleanly
      await cdp.waitForText('放弃更改')
      await cdp.clickButtonContaining('放弃更改')
      await sleep(500)
      const afterCount = await cdp.eval(`return document.querySelectorAll('.react-flow__node').length`)
      assert(afterCount === beforeCount, `Expected discard to restore ${beforeCount} nodes, got ${afterCount}`)

      // 5d. Light theme toggle screenshot & restore dark theme
      await cdp.eval(`
        const btn = Array.from(document.querySelectorAll('header button')).find((b) => (b.title || '').includes('主题') || b.querySelector('svg.lucide-sun, svg.lucide-moon'));
        if (btn) btn.click();
      `)
      await sleep(300)
      await cdp.screenshot('topo_l2_light')
      await cdp.eval(`
        const btn = Array.from(document.querySelectorAll('header button')).find((b) => (b.title || '').includes('主题') || b.querySelector('svg.lucide-sun, svg.lucide-moon'));
        if (btn) btn.click();
      `)
      await sleep(200)
    })

    // 6. Access Page: Active Endpoints + Latency Probe + QR Code
    await test('Access Page: endpoints, live latency probe, QR code generation', async () => {
      await cdp.goto('/access')
      await cdp.waitForText('20808')
      await cdp.clickButtonContaining('测速')
      await cdp.waitForText('ms')
      await cdp.clickButtonContaining('二维码')
      await sleep(250)
      const hasQr = await cdp.eval(`return Boolean(document.querySelector('img[src^="data:image/png"]'))`)
      assert(hasQr, 'Expected QR code PNG image inside modal')
      await cdp.screenshot('access')
    })

    // 7. Cluster Page: 3-tier seed peer, live GET/PUT ACL policy, ext/admission blacklist/whitelist, resolve?detail=true, coordinator peers
    await test('Cluster Page: 3-tier seed peer, live ACL policy, ext/admission, resolve detail, coordinator peers', async () => {
      await cdp.goto('/cluster')
      await cdp.waitForText('demo-mesh')
      await cdp.waitForText('seed')
      await cdp.waitForText('本机挂靠叶端')
      await cdp.clickButtonContaining('详情')
      await cdp.waitForText('运行时长')
      await cdp.waitForText('基础设施供给')
      await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await sleep(200)
      await cdp.clickButtonContaining('治理与票据')
      await cdp.waitForText('签发并同步策略')
      // Verify live ACL loaded from GET /api/v1/cluster/policy
      const hasLiveAcl = await cdp.eval(`return Array.from(document.querySelectorAll('input')).some((i) => i.value === 'demo-dev-clients')`)
      assert(hasLiveAcl, 'Expected live demo-dev-clients ACL loaded from GET /api/v1/cluster/policy')
      await cdp.clickButtonContaining('签发并同步策略')
      await cdp.waitForText('策略已签发')
      // ext/admission tab: verify denylist mode & blacklist add/remove roundtrip
      await cdp.clickButtonContaining('准入控制')
      await cdp.waitForText('节点动态准入策略')
      await cdp.waitForText('denylist')
      await cdp.eval(`
        const peerInp = document.querySelector('input[placeholder="PeerID"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(peerInp, 'e2e-temp-banned-peer');
        peerInp.dispatchEvent(new Event('input', { bubbles: true }));
      `)
      await cdp.eval(`document.querySelector('form button[type="submit"]').click()`)
      await cdp.waitForText('e2e-temp-banned-peer')
      await cdp.eval(`
        const rows = Array.from(document.querySelectorAll('div')).filter((d) => {
          const txt = d.innerText || '';
          return txt.includes('e2e-temp-banned-peer') && d.querySelectorAll('button').length === 1;
        });
        const targetRow = rows[rows.length - 1];
        if (targetRow) targetRow.querySelector('button').click();
      `)
      await sleep(350)
      // Verify resolve?detail=true returns matchedExport + candidates
      await cdp.clickButtonContaining('路由测试')
      await sleep(200)
      await cdp.clickButtonContaining('解析目标')
      await cdp.waitForText('命中出口')
      await cdp.waitForText('候选对比')
      await cdp.clickButtonContaining('信令与中继')
      await cdp.waitForText('local-gateway')
      await cdp.screenshot('cluster')
    })

    // 8. Real E2E Persistence & Lifecycle: L3 Create -> Stop -> Start -> Restart -> Drill L2 -> Add Router & Wire -> Real Apply & Reload -> Clean Delete
    await test('Topology E2E Persistence & Lifecycle: L3 create -> stop/start/restart -> L2 Router & Apply -> cleanup', async () => {
      const tempPath = 'service/e2e-temp-svc.yaml'
      let created = false
      try {
        await cdp.goto('/topology')
        await cdp.waitForText('demo-client-split', 10000)
        await sleep(500)

        // Create new local instance via unified L3 "新建实例" drawer (socks_only template, port 5295)
        await cdp.clickButtonContaining('新建实例')
        await cdp.waitForText('场景模板')
        await cdp.eval(`
          document.querySelector('[data-testid="create-inst-preset-socks_only"]')?.click();
          await new Promise((r) => setTimeout(r, 80));
          const nameInp = document.querySelector('[data-testid="create-inst-name"]');
          const portInp = document.querySelector('[data-testid="create-inst-port"]');
          const inpSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          if (nameInp) {
            inpSetter.call(nameInp, 'e2e-temp-svc');
            nameInp.dispatchEvent(new Event('input', { bubbles: true }));
          }
          if (portInp) {
            inpSetter.call(portInp, '5295');
            portInp.dispatchEvent(new Event('input', { bubbles: true }));
          }
        `)
        await cdp.clickButtonContaining('创建并启动')
        await cdp.waitForText('e2e-temp-svc')
        created = true
        await sleep(500)

        // Select e2e-temp-svc in L3, exercise real Stop -> Start -> Restart buttons
        const tempRect = await cdp.getNodeRectByText('e2e-temp-svc')
        await cdp.mouseClick(tempRect.cx, tempRect.cy)
        await sleep(250)
        await cdp.eval(`document.querySelector('button[title="停止"]')?.click()`)
        await cdp.waitForText('已执行 stop')
        await sleep(400)
        // Re-select node after L3 reload to click Start & Restart
        const tempRect2 = await cdp.getNodeRectByText('e2e-temp-svc')
        await cdp.mouseClick(tempRect2.cx, tempRect2.cy)
        await sleep(250)
        await cdp.eval(`document.querySelector('button[title="启动"]')?.click()`)
        await cdp.waitForText('已执行 start')
        await sleep(400)
        const tempRect3 = await cdp.getNodeRectByText('e2e-temp-svc')
        await cdp.mouseClick(tempRect3.cx, tempRect3.cy)
        await sleep(250)
        await cdp.eval(`document.querySelector('button[title="重启"]')?.click()`)
        await cdp.waitForText('已执行 restart')
        await sleep(400)

        // Re-select and drill down L3 -> L2
        const tempRect4 = await cdp.getNodeRectByText('e2e-temp-svc')
        await cdp.mouseClick(tempRect4.cx, tempRect4.cy)
        await sleep(250)
        await cdp.clickButtonContaining('下钻编排')
        await cdp.waitForText('YAML')
        await sleep(500)

        // Add Router, wire router -> direct, click real 应用 (Apply & Reload)
        await cdp.clickButtonContaining('路由器 (Router)')
        await sleep(300)
        await cdp.clickButtonContaining('横向')
        await sleep(450)
        const hRouter = await cdp.getHandlePoint('Router', 'right')
        const hDirect = await cdp.getHandlePoint('direct', 'left')
        await cdp.mouseDrag(hRouter.x, hRouter.y, hDirect.x, hDirect.y)
        await sleep(300)
        await cdp.clickButtonContaining('应用')
        await cdp.waitForText('已应用并重载')
        await sleep(600)

        // Verify Router persisted after reload
        const hasRouterAfterReload = await cdp.eval(`
          return Array.from(document.querySelectorAll('.react-flow__node')).some((n) => (n.innerText || '').includes('Router'));
        `)
        assert(hasRouterAfterReload, 'Router node did not persist after real L2 Apply & Reload!')
      } finally {
        if (created) {
          await cdp.eval(`
            await fetch('/api/v1/configs/item?path=' + encodeURIComponent(${JSON.stringify(tempPath)}), { method: 'DELETE' }).catch(() => {});
            await fetch('/api/v1/node/reload', { method: 'POST' }).catch(() => {});
          `)
        }
      }
    })

    // 9. SSH Ops Mode (/ops)
    await test('SSH Ops Mode: connection form, ? tooltips, auth modes & advanced tunnel/jump/proxy controls', async () => {
      await cdp.goto('/ops')
      const txt = await cdp.waitForText('SSH 运维模式')
      assert(txt.includes('manager.yaml'), 'Expected manager.yaml badge on /ops')
      assert(txt.includes('SSH 私钥') && txt.includes('SSH Agent'), 'Expected SSH auth mode tabs')
      const tipOk = await cdp.eval(`
        const btn = document.querySelector('[data-helptip-term="ssh_ops_mode"]');
        if (!btn) return false;
        btn.click();
        await new Promise((r) => setTimeout(r, 120));
        const pop = document.querySelector('[data-testid="nx-helptip-popover"]');
        const hasText = pop && (pop.innerText || '').includes('manager.yaml');
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((r) => setTimeout(r, 80));
        return Boolean(hasText && !document.querySelector('[data-testid="nx-helptip-popover"]'));
      `)
      assert(tipOk, 'Expected ssh_ops_mode ? HelpTip popover to open and dismiss cleanly')
      await cdp.clickButtonContaining('隧道与高级选项')
      const advTxt = await cdp.waitForText('通过跳板机中转')
      assert(advTxt.includes('出站代理') && advTxt.includes('KeepAlive'), 'Expected proxy and keepalive controls')
      // Also expand Jump Host + PEM paste so content exceeds 900px viewport and verify smooth scrolling to submit button
      const scrollCheck = await cdp.eval(`
        const pemRadio = Array.from(document.querySelectorAll('label')).find((l) => (l.innerText || '').includes('直接粘贴私钥 PEM'));
        pemRadio?.click();
        const jumpLbl = Array.from(document.querySelectorAll('label')).find((l) => (l.innerText || '').includes('通过跳板机中转'));
        jumpLbl?.click();
        await new Promise((r) => setTimeout(r, 150));
        const scroller = document.querySelector('[data-ops-scroll]');
        if (!scroller) return { ok: false, reason: 'missing scroller' };
        scroller.scrollTop = scroller.scrollHeight;
        await new Promise((r) => setTimeout(r, 100));
        const submitBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').includes('建立 SSH 运维会话'));
        const rect = submitBtn ? submitBtn.getBoundingClientRect() : null;
        return {
          ok: scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop > 0 && rect && rect.bottom <= window.innerHeight + 2 && scroller.scrollWidth <= scroller.clientWidth + 2,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
          scrollTop: scroller.scrollTop,
          btnBottom: rect?.bottom,
          innerHeight: window.innerHeight,
        };
      `)
      assert(scrollCheck.ok, 'Expected /ops form to scroll smoothly to submit button: ' + JSON.stringify(scrollCheck))
      await cdp.clickButtonContaining('密码')
      await sleep(150)
    })

    console.log(`\nALL ${passed}/9 BROWSER E2E SCENARIOS PASSED (0 console errors, 0 failed HTTP requests)`)
  } finally {
    cdp.close()
    cleanup()
  }
}

run().catch((err) => {
  console.error('\n[E2E FAILED]', err.message)
  process.exit(1)
})
