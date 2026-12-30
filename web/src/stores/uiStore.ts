import { create } from 'zustand'

export type ThemeMode = 'dark' | 'light'
export type LangCode = 'zh' | 'en'
export type TourKind = 'full' | 'topology'

export interface ToastMessage {
  id: number
  kind: 'ok' | 'err' | 'warn' | 'info'
  title: string
  detail?: string
}

interface UIState {
  theme: ThemeMode
  lang: LangCode
  sidebarCollapsed: boolean
  commandOpen: boolean
  tourKind: TourKind | null
  tourStep: number
  toasts: ToastMessage[]
  toggleTheme: () => void
  setTheme: (t: ThemeMode) => void
  toggleLang: () => void
  setSidebarCollapsed: (v: boolean) => void
  setCommandOpen: (v: boolean) => void
  startTour: (kind: TourKind) => void
  setTourStep: (step: number) => void
  stopTour: () => void
  notify: (kind: ToastMessage['kind'], title: string, detail?: string) => void
  dismissToast: (id: number) => void
}

const KEY_THEME = 'nx_w_theme'
const KEY_LANG = 'nx_w_lang'
const KEY_SIDEBAR = 'nx_w_sidebar'

function applyThemeClass(t: ThemeMode) {
  const root = document.documentElement
  if (t === 'dark') root.classList.add('dark')
  else root.classList.remove('dark')
}

const initialTheme = ((typeof localStorage !== 'undefined' && localStorage.getItem(KEY_THEME)) as ThemeMode) || 'dark'
const initialLang = ((typeof localStorage !== 'undefined' && localStorage.getItem(KEY_LANG)) as LangCode) || 'zh'
const initialSidebar = typeof localStorage !== 'undefined' && localStorage.getItem(KEY_SIDEBAR) === '1'

if (typeof document !== 'undefined') {
  applyThemeClass(initialTheme)
}

let toastSeq = 1

export const useUIStore = create<UIState>((set) => ({
  theme: initialTheme,
  lang: initialLang,
  sidebarCollapsed: initialSidebar,
  commandOpen: false,
  tourKind: null,
  tourStep: 0,
  toasts: [],
  setTheme: (theme) => {
    applyThemeClass(theme)
    localStorage.setItem(KEY_THEME, theme)
    set({ theme })
  },
  toggleTheme: () =>
    set((s) => {
      const next: ThemeMode = s.theme === 'dark' ? 'light' : 'dark'
      applyThemeClass(next)
      localStorage.setItem(KEY_THEME, next)
      return { theme: next }
    }),
  toggleLang: () =>
    set((s) => {
      const next: LangCode = s.lang === 'zh' ? 'en' : 'zh'
      localStorage.setItem(KEY_LANG, next)
      return { lang: next }
    }),
  setSidebarCollapsed: (v) => {
    localStorage.setItem(KEY_SIDEBAR, v ? '1' : '0')
    set({ sidebarCollapsed: v })
  },
  setCommandOpen: (v) => set({ commandOpen: v }),
  startTour: (kind) => set({ tourKind: kind, tourStep: 0 }),
  setTourStep: (step) => set({ tourStep: step }),
  stopTour: () => set({ tourKind: null, tourStep: 0 }),
  notify: (kind, title, detail) => {
    const id = toastSeq++
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, title, detail }] }))
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }))
    }, 4500)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}))
