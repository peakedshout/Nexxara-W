import { useCallback } from 'react'
import { useUIStore, type LangCode } from '../stores/uiStore'

/**
 * Lightweight bilingual selector for technical manual copy.
 * Avoids empty i18n dictionary indirection while keeping call sites uniform.
 */
export function bi(lang: LangCode, zh: string, en: string): string {
  return lang === 'zh' ? zh : en
}

export function useLang(): LangCode {
  return useUIStore((s) => s.lang)
}

export function useIsZh(): boolean {
  return useUIStore((s) => s.lang === 'zh')
}

export function useT(): (zh: string, en: string) => string {
  const lang = useUIStore((s) => s.lang)
  return useCallback((zh: string, en: string) => (lang === 'zh' ? zh : en), [lang])
}
