import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { useUIStore, type TourKind } from '../stores/uiStore'
import { Button } from './primitives'

interface TourStepDef {
  route: string
  selector: string
  titleZh: string
  titleEn: string
  bodyZh: string
  bodyEn: string
  placement?: 'bottom' | 'top' | 'right' | 'left'
}

const TOURS: Record<TourKind, TourStepDef[]> = {
  full: [
    {
      route: '/dashboard',
      selector: '[data-tour="node-switcher"]',
      titleZh: '切换本机或远程节点',
      titleEn: 'Switch Local or Remote Node',
      bodyZh: '随时点击左上角这里，可在「本机管理」与「远程连接」之间无缝切换，管理多台服务器。',
      bodyEn: 'Click here anytime to switch between local management and saved remote nodes.',
      placement: 'bottom',
    },
    {
      route: '/dashboard',
      selector: '[data-tour="proc-metrics"]',
      titleZh: '实时监控本机进程开销',
      titleEn: 'Live Process Resource Overhead',
      bodyZh: '这里每 3 秒刷新一次本机 CPU 占比、常驻内存 (RSS)、并发协程和打开句柄数，方便随时掌握开销。',
      bodyEn: 'Live CPU, RSS memory, goroutines, and open file descriptors updated every 3 seconds.',
      placement: 'bottom',
    },
    {
      route: '/instances',
      selector: '[data-tour="inst-create"]',
      titleZh: '从场景模板一键新建实例',
      titleEn: 'Create Instances from Presets',
      bodyZh: '点击「新建实例」，可直接使用本地代理、穿透组网、多跳中继、nxrpc 内网穿透等 12 种开箱模板。',
      bodyEn: 'Pick from 12 ready-to-run templates including local proxy, mesh tunnels, and reverse proxy.',
      placement: 'bottom',
    },
    {
      route: '/instances',
      selector: '[data-tour="inst-workbench"]',
      titleZh: '双模配置工作台（表单 + YAML）',
      titleEn: 'Dual-Mode Config Workbench',
      bodyZh: '已为你预置 3 个演示实例（分流代理 + 一对真实联动的 nxrpc 反向穿透）。表单与 YAML 双向同步，改完点击「保存并应用」即热重载。',
      bodyEn: '3 live demo instances are preloaded. Form and YAML stay in sync with live hot-reload.',
      placement: 'left',
    },
    {
      route: '/access',
      selector: '[data-tour="access-endpoints"]',
      titleZh: '客户端一键入网与测速',
      titleEn: 'Client Onboarding & Probe',
      bodyZh: '这里自动汇总全部活跃入站端口，支持一键测速、生成客户端扫码二维码和复制终端代理命令。',
      bodyEn: 'Auto-discovers active ingress ports with latency probe, QR codes, and copyable URIs.',
      placement: 'bottom',
    },
    {
      route: '/topology?mode=instance',
      selector: '[data-tour="topo-modes"]',
      titleZh: '拓扑视图与编排',
      titleEn: 'Topology & Orchestration',
      bodyZh: '顶部切换「集群 / 多实例 / 单实例」视角，支持双击下钻、多布局切换以及画布连线编排。',
      bodyEn: 'Switch between Cluster, Instances, and Single Instance views with multi-layout and visual editing.',
      placement: 'bottom',
    },
  ],
  topology: [
    {
      route: '/topology?mode=instance',
      selector: '[data-tour="topo-modes"]',
      titleZh: '第 1 步：切换视角',
      titleEn: 'Step 1: Switch View',
      bodyZh: '「集群」查看节点互联或设计多节点组网；「多实例」查看跨实例调用关系并支持连线互联；「单实例」编辑单个实例内部组件。',
      bodyEn: 'Cluster shows nodes & mesh design; Instances shows cross-instance links; Instance edits one service.',
      placement: 'bottom',
    },
    {
      route: '/topology?mode=instance',
      selector: '[data-tour="topo-palette"]',
      titleZh: '第 2 步：左侧列表与组件',
      titleEn: 'Step 2: Left Rail & Palette',
      bodyZh: '集群和多实例视图下可快速定位节点或实例；单实例视图下点击组件即可添加到画布。',
      bodyEn: 'Locate nodes or instances in overview modes, or click components to add them in Single Instance mode.',
      placement: 'right',
    },
    {
      route: '/topology?mode=instance',
      selector: '[data-tour="topo-canvas"]',
      titleZh: '第 3 步：画布拖拽与连线',
      titleEn: 'Step 3: Drag & Connect',
      bodyZh: '拖动任意节点调整位置；从节点圆点拖到另一节点即可连线（四向自动贴合），选中后按 Delete 删除。',
      bodyEn: 'Drag nodes to arrange or connect handles from any side. Press Delete to remove.',
      placement: 'left',
    },
    {
      route: '/topology?mode=instance',
      selector: '[data-tour="topo-inspector"]',
      titleZh: '第 4 步：右侧属性与快捷连线',
      titleEn: 'Step 4: Inspector & Quick Link',
      bodyZh: '点击节点后可在右侧修改参数、下钻进入下一层视图，或直接通过「快捷连线」一键绑定/断开。',
      bodyEn: 'Select a node to edit properties, drill down, or use Quick Link chips.',
      placement: 'left',
    },
    {
      route: '/topology?mode=instance',
      selector: '[data-tour="topo-apply"]',
      titleZh: '第 5 步：切换布局并应用',
      titleEn: 'Step 5: Layout & Apply',
      bodyZh: '顶部可随时切换「放射 / 力导向 / 横向 / 纵向」排版，单实例修改后点击「预览」和「应用」即可热重载。',
      bodyEn: 'Switch between Radial, Force, Horizontal, and Vertical layouts, then Preview and Apply changes live.',
      placement: 'bottom',
    },
  ],
}

interface SpotlightRect {
  top: number
  left: number
  width: number
  height: number
}

export function OnboardingGuide() {
  const navigate = useNavigate()
  const location = useLocation()
  const { lang, tourKind, tourStep, setTourStep, stopTour } = useUIStore()
  const zh = lang === 'zh'

  const steps = tourKind ? TOURS[tourKind] : []
  const current = steps[tourStep] || null

  const [rect, setRect] = useState<SpotlightRect | null>(null)

  const measureTarget = useCallback(() => {
    if (!current) {
      setRect(null)
      return false
    }
    const el = document.querySelector(current.selector) as HTMLElement | null
    if (!el) return false
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return false
    const pad = 6
    setRect({
      top: Math.max(4, r.top - pad),
      left: Math.max(4, r.left - pad),
      width: Math.min(window.innerWidth - 8, r.width + pad * 2),
      height: Math.min(window.innerHeight - 8, r.height + pad * 2),
    })
    return true
  }, [current])

  // Navigate to the step's target route when needed
  useEffect(() => {
    if (!current) return
    const [targetPath, targetQuery] = current.route.split('?')
    const curFull = location.pathname + (location.search || '')
    const wantFull = targetQuery ? `${targetPath}?${targetQuery}` : targetPath
    if (location.pathname !== targetPath || (targetQuery && curFull !== wantFull)) {
      navigate(current.route)
    }
  }, [current, location.pathname, location.search, navigate])

  // Poll briefly for lazy-loaded page elements to mount, then track resize/scroll
  useEffect(() => {
    if (!current) {
      setRect(null)
      return
    }
    setRect(null)
    let tries = 0
    let scrolled = false
    const tick = () => {
      const el = document.querySelector(current.selector) as HTMLElement | null
      if (el) {
        if (!scrolled) {
          scrolled = true
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
        }
        measureTarget()
      }
      tries++
    }
    tick()
    const timer = window.setInterval(() => {
      tick()
      if (tries > 20) window.clearInterval(timer)
    }, 120)

    const onReflow = () => void measureTarget()
    window.addEventListener('resize', onReflow)
    window.addEventListener('scroll', onReflow, true)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', onReflow)
      window.removeEventListener('scroll', onReflow, true)
    }
  }, [current, location.pathname, location.search, measureTarget])

  // Keyboard navigation
  useEffect(() => {
    if (!tourKind || !current) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopTour()
      else if (e.key === 'ArrowRight') {
        if (tourStep < steps.length - 1) setTourStep(tourStep + 1)
        else stopTour()
      } else if (e.key === 'ArrowLeft' && tourStep > 0) {
        setTourStep(tourStep - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tourKind, current, tourStep, steps.length, setTourStep, stopTour])

  if (!tourKind || !current) return null

  const isFirst = tourStep === 0
  const isLast = tourStep === steps.length - 1

  // Compute safe popover coordinates inside the viewport
  const cardWidth = 340
  const cardHeight = 196
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800

  let cardTop = Math.round(vh / 2 - cardHeight / 2)
  let cardLeft = Math.round(vw / 2 - cardWidth / 2)

  if (rect) {
    const gap = 14
    const pref = current.placement || 'bottom'
    if (pref === 'right' && rect.left + rect.width + gap + cardWidth <= vw - 12) {
      cardLeft = rect.left + rect.width + gap
      cardTop = Math.min(Math.max(12, rect.top), vh - cardHeight - 12)
    } else if (pref === 'left' && rect.left - gap - cardWidth >= 12) {
      cardLeft = rect.left - gap - cardWidth
      cardTop = Math.min(Math.max(12, rect.top), vh - cardHeight - 12)
    } else if (rect.top + rect.height + gap + cardHeight <= vh - 12) {
      cardTop = rect.top + rect.height + gap
      cardLeft = Math.min(Math.max(12, rect.left), vw - cardWidth - 12)
    } else if (rect.top - gap - cardHeight >= 12) {
      cardTop = rect.top - gap - cardHeight
      cardLeft = Math.min(Math.max(12, rect.left), vw - cardWidth - 12)
    } else {
      cardTop = Math.min(Math.max(16, rect.top + 20), vh - cardHeight - 16)
      cardLeft = Math.min(Math.max(16, vw - cardWidth - 24), vw - cardWidth - 16)
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      {/* Clickable transparent layer to prevent stray edits during tour */}
      <div className="fixed inset-0" onClick={stopTour} />

      {/* Crisp Spotlight Cutout */}
      {rect ? (
        <div
          className="pointer-events-none fixed rounded-xl border-2 border-[var(--fg)] transition-all duration-200"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62)',
          }}
        />
      ) : (
        <div className="pointer-events-none fixed inset-0 bg-black/55" />
      )}

      {/* Anchored Walkthrough Popover Card */}
      <div
        className="nx-card fixed z-50 rounded-2xl p-4 shadow-2xl transition-all duration-200"
        style={{ top: cardTop, left: cardLeft, width: cardWidth }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="nx-mono text-[11px] font-medium text-[var(--fg-muted)]">
            {zh ? `操作引导 ${tourStep + 1} / ${steps.length}` : `Step ${tourStep + 1} / ${steps.length}`}
          </span>
          <button
            type="button"
            onClick={stopTour}
            title={zh ? '结束引导 (Esc)' : 'Close (Esc)'}
            className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <h3 className="mt-1.5 text-[14px] font-semibold tracking-[-0.01em]">
          {zh ? current.titleZh : current.titleEn}
        </h3>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--fg-secondary)]">
          {zh ? current.bodyZh : current.bodyEn}
        </p>

        {/* Progress Dots + Navigation */}
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          <div className="flex items-center gap-1">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === tourStep ? 'w-4 bg-[var(--fg)]' : 'w-1.5 bg-[var(--border-strong)]'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <Button size="sm" variant="secondary" onClick={() => setTourStep(tourStep - 1)}>
                <ArrowLeft className="h-3 w-3" />
                {zh ? '上一步' : 'Prev'}
              </Button>
            )}
            {isLast ? (
              <Button size="sm" variant="primary" onClick={stopTour}>
                <Check className="h-3 w-3" />
                {zh ? '完成' : 'Done'}
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => setTourStep(tourStep + 1)}>
                {zh ? '下一步' : 'Next'}
                <ArrowRight className="h-3 w-3" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
