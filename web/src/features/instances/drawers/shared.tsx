import type React from 'react'
import { useEffect, useState } from 'react'
import { HelpTip } from '../../../design-system/primitives'
import type { GlossaryKey } from '../../../lib/glossary'

export interface TransportRef {
  name: string
  type: string
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h4 className="text-[12px] font-semibold tracking-tight text-[var(--fg)]">{children}</h4>
}

export function Field({
  label,
  tip,
  children,
}: {
  label: string
  tip?: GlossaryKey
  children: React.ReactNode
}) {
  return (
    <div>
      <label className="nx-label mb-1 flex items-center gap-1">
        <span>{label}</span>
        {tip && <HelpTip term={tip} size="xs" />}
      </label>
      {children}
    </div>
  )
}

/**
 * Buffered comma-separated list input that lets users type commas and spaces naturally
 * without stripping trailing delimiters mid-keystroke; commits parsed array on blur or Enter.
 */
export function BufferedCsvInput({
  value,
  onCommit,
  placeholder,
  className = 'nx-input nx-mono w-full rounded-md px-2.5 py-1.5 text-[12px]',
  resetKey,
  list,
}: {
  value: string[]
  onCommit: (items: string[]) => void
  placeholder?: string
  className?: string
  resetKey?: string | number
  list?: string
}) {
  const joined = value.join(', ')
  const [text, setText] = useState(joined)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setText(joined)
  }, [joined, resetKey, focused])

  const commit = (raw: string) => {
    const items = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    onCommit(items)
  }

  return (
    <input
      type="text"
      list={list}
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setFocused(false)
        commit(text)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit(text)
          ;(e.currentTarget as HTMLInputElement).blur()
        }
      }}
      placeholder={placeholder}
      className={className}
    />
  )
}
