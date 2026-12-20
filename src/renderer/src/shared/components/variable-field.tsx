import {
  type ClipboardEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { isResponseReference, referenceLabel } from '@/lib/response-references'
import { plainButtonClass } from '@/shared/components/plain-button'
import { ReferenceNamesContext, VariableReferenceContext } from '@/shared/components/variable-reference-context'
import { COMMON_TEXT } from '@/shared/constants/common-text.constants'
import { Button, Input, jsonTokens, Textarea } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { isVariableToken } from '@/shared/utils/dom'

export type VariableSuggestion = { name: string; scope: string; value?: string; secret?: boolean }

type CommonProps = {
  value: string
  onValueChange: (value: string) => void
  suggestions: VariableSuggestion[]
  onVariableClick: (name: string, sourceValue: string) => void
}

type InputProps = CommonProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { mono?: boolean }
type TextareaProps = CommonProps &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
    mono?: boolean
    // Colors JSON keys, strings, numbers, and literals in the overlay.
    highlight?: 'json'
  }

type Match = { start: number; cursor: number; prefix: string }
type MenuPosition = { left: number; width: number; maxHeight: number; top?: number; bottom?: number }

export function useDebouncedEditorValue(
  value: string,
  onValueChange: (value: string) => void,
  delay = 250,
  maxWait = 1000,
): [string, (value: string) => void, () => void] {
  const [draft, setDraft] = useState(value)
  const draftRef = useRef(value)
  const parentValueRef = useRef(value)
  const callbackRef = useRef(onValueChange)
  // The callback of the value a draft was typed in. When the value changes to another request, the draft is saved to this one.
  const targetRef = useRef(onValueChange)
  const pendingRef = useRef(false)
  const debounceTimerRef = useRef<number | undefined>(undefined)
  const maxWaitTimerRef = useRef<number | undefined>(undefined)
  callbackRef.current = onValueChange

  const clearTimers = () => clearDraftTimers(debounceTimerRef, maxWaitTimerRef)
  const flush = () => {
    if (!pendingRef.current) return
    pendingRef.current = false
    clearTimers()
    parentValueRef.current = draftRef.current
    targetRef.current(draftRef.current)
  }
  const update = (nextValue: string) => {
    draftRef.current = nextValue
    setDraft(nextValue)
    targetRef.current = callbackRef.current
    pendingRef.current = true
    if (debounceTimerRef.current !== undefined) window.clearTimeout(debounceTimerRef.current)
    debounceTimerRef.current = window.setTimeout(flush, delay)
    if (maxWaitTimerRef.current === undefined) maxWaitTimerRef.current = window.setTimeout(flush, maxWait)
  }

  useEffect(() => {
    if (value === parentValueRef.current) return
    // A draft still waiting to be saved was typed in the previous value, so it is saved there before the new value comes in.
    if (pendingRef.current) {
      pendingRef.current = false
      clearDraftTimers(debounceTimerRef, maxWaitTimerRef)
      targetRef.current(draftRef.current)
    }
    parentValueRef.current = value
    if (value === draftRef.current) return
    clearDraftTimers(debounceTimerRef, maxWaitTimerRef)
    draftRef.current = value
    setDraft(value)
  }, [value])
  useEffect(() => () => clearDraftTimers(debounceTimerRef, maxWaitTimerRef), [])

  return [draft, update, flush]
}

// Cancels the pending debounce and max-wait timers of a draft field.
function clearDraftTimers(debounceTimerRef: { current: number | undefined }, maxWaitTimerRef: { current: number | undefined }) {
  if (debounceTimerRef.current !== undefined) window.clearTimeout(debounceTimerRef.current)
  if (maxWaitTimerRef.current !== undefined) window.clearTimeout(maxWaitTimerRef.current)
  debounceTimerRef.current = undefined
  maxWaitTimerRef.current = undefined
}

function getMatch(value: string, cursor: number): Match | null {
  const beforeCursor = value.slice(0, cursor)
  const match = beforeCursor.match(/\{\{\s*([\w.-]*)$/)
  if (!match || match.index === undefined) return null
  return { start: match.index, cursor, prefix: match[1] }
}

// The menu opens below the field and shrinks to the room there is, so it never leaves the window. It opens above the field only when
// there is too little room below and more above.
const suggestionMenuMaxHeight = 230
const minimumRoomBelow = 100
// The menu scrolls, so Ctrl+Space can list every saved response and variable, not only the first few.
const maxSuggestions = 50
// The last entry of the menu when a reference editor is open. The ellipsis cannot be typed into a variable name, so it never clashes with one.
const addReferenceEntry = '…'

export function placeSuggestionMenu(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'>,
  viewport: { width: number; height: number },
): MenuPosition {
  const width = Math.min(Math.max(rect.width, 220), 360, viewport.width - 16)
  const left = Math.max(8, Math.min(rect.left, viewport.width - width - 8))
  const spaceBelow = viewport.height - rect.bottom - 8
  const spaceAbove = rect.top - 8
  if (spaceBelow >= minimumRoomBelow || spaceBelow >= spaceAbove) {
    return { left, width, top: rect.bottom + 4, maxHeight: Math.min(suggestionMenuMaxHeight, Math.max(spaceBelow, 0)) }
  }
  const maxHeight = Math.min(suggestionMenuMaxHeight, Math.max(spaceAbove, 0))
  // Anchored by the bottom edge: the menu's real height is smaller than maxHeight, so a top offset would leave a gap above the field.
  return { left, width, bottom: viewport.height - rect.top + 4, maxHeight }
}

// The rectangle to anchor the menu to. In a multi-line editor that is the caret's line, not the whole editor, so the menu opens next to the text being typed.
function anchorRect(element: HTMLElement): Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'> {
  const selection = window.getSelection()
  if (element.isContentEditable && selection && selection.rangeCount > 0 && element.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0).cloneRange()
    const caret = range.getClientRects()[0] ?? range.getBoundingClientRect()
    if (caret.height > 0) return caret
  }
  return element.getBoundingClientRect()
}

function getMenuPosition(element: HTMLElement): MenuPosition {
  return placeSuggestionMenu(anchorRect(element), { width: window.innerWidth, height: window.innerHeight })
}

type ReferenceLabels = { saved: string; broken: string; requestName: (requestId: string) => string | undefined }

function useReferenceLabels(): ReferenceLabels {
  const { t } = useTranslation('common')
  const requestName = useContext(ReferenceNamesContext)
  return { saved: t(COMMON_TEXT.references.saved), broken: t(COMMON_TEXT.references.broken), requestName }
}

// A saved-response reference is broken when the active environment has no saved response for its request yet.
export function isBrokenReference(name: string, suggestions: VariableSuggestion[]): boolean {
  if (!isResponseReference(name)) return false
  const requestId = name.trim().split('.')[1] ?? ''
  return !suggestions.some((item) => item.name.startsWith(`response.${requestId}.`))
}

// The text under a chip. A reference says whether it reads a saved response or is still waiting for one.
function tokenTitle(name: string, suggestions: VariableSuggestion[], labels: ReferenceLabels, masked = false): string {
  if (isResponseReference(name) && !suggestions.some((item) => item.name === name)) {
    return `${name}\n${isBrokenReference(name, suggestions) ? labels.broken : labels.saved}`
  }
  return getVariableTooltip(
    suggestions.find((item) => item.name === name),
    name,
    masked,
  )
}

function getVariableTooltip(item: VariableSuggestion | undefined, name: string, masked = false): string {
  if (!item) return `Variable ${name} is not defined. Click to add it.`
  if (item.secret || masked) return `${name} · ${item.scope}\nValue hidden`
  return `${name} · ${item.scope}\n${item.value ? `Value: ${item.value}` : 'Value is empty'}`
}

// compact shows a saved-response reference as a short label, such as "Login › data.token". It is for a field that is not being edited, because the
// field's own text is still the long form, and the two only line up while the field is shown as it is. onReference gets the reference text
// and where its braces start and end in the whole value, so a click can edit it. offset is where this text starts in the whole value.
type RenderOptions = { compact?: boolean; offset?: number; onReference?: (name: string, start: number, end: number) => void }

function renderVariableText(
  value: string,
  suggestions: VariableSuggestion[],
  onClick: (name: string) => void,
  masked: boolean,
  labels: ReferenceLabels,
  { compact = false, offset = 0, onReference }: RenderOptions = {},
) {
  if (!value.includes('{{')) return masked ? '•'.repeat(value.length) : value
  const knownNames = new Set(suggestions.map((item) => item.name))
  const tokens = /\{\{\s*([^{}]+?)\s*\}\}/g
  const parts: ReactNode[] = []
  let cursor = 0
  for (let match = tokens.exec(value); match; match = tokens.exec(value)) {
    const name = match[1].trim()
    const prefix = value.slice(cursor, match.index)
    if (prefix) parts.push(<span key={`text-${cursor}`}>{masked ? '•'.repeat(prefix.length) : prefix}</span>)
    const reference = isResponseReference(name)
    const known = knownNames.has(name) || (reference && !isBrokenReference(name, suggestions))
    const start = offset + match.index
    const open = () => {
      if (reference) onReference?.(name, start, start + match[0].length)
      else onClick(name)
    }
    parts.push(
      // biome-ignore lint/a11y/useSemanticElements: the token must stay a span so it can sit inside the text editor overlay
      <span
        key={`variable-${match.index}`}
        className={cn('variable-token', !known && 'variable-token-missing')}
        title={tokenTitle(name, suggestions, labels, masked)}
        role="button"
        tabIndex={0}
        onClick={(event) => {
          event.stopPropagation()
          open()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          open()
        }}
      >
        {compact && reference ? referenceLabel(name, labels.requestName) : `{{${name}}}`}
      </span>,
    )
    cursor = match.index + match[0].length
  }
  const suffix = value.slice(cursor)
  if (suffix) parts.push(<span key={`text-${cursor}`}>{masked ? '•'.repeat(suffix.length) : suffix}</span>)
  return parts
}

function useVariableField(onValueChange: (value: string) => void, suggestions: VariableSuggestion[]) {
  const elementRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()
  const [match, setMatch] = useState<Match | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const requestReference = useContext(VariableReferenceContext)
  const filtered = (() => {
    if (!match) return []
    const query = match.prefix.toLowerCase()
    const matching = suggestions.filter((item) => item.name.toLowerCase().startsWith(query)).slice(0, maxSuggestions)
    return requestReference && !query ? [...matching, { name: addReferenceEntry, scope: '' }] : matching
  })()

  function syncMatch(element: HTMLInputElement | HTMLTextAreaElement) {
    elementRef.current = element
    const next = getMatch(element.value, element.selectionStart ?? element.value.length)
    setMatch(next)
    setSelectedIndex(0)
    if (next) setPosition(getMenuPosition(element))
  }

  useLayoutEffect(() => {
    const element = elementRef.current
    const overlay = overlayRef.current
    if (!element || !overlay) return
    const style = getComputedStyle(element)
    overlay.style.fontFamily = element instanceof HTMLInputElement && element.type === 'password' ? 'var(--font-data)' : style.fontFamily
    overlay.style.fontSize = style.fontSize
    overlay.style.fontWeight = style.fontWeight
    overlay.style.fontStyle = style.fontStyle
    overlay.style.lineHeight = style.lineHeight
    overlay.style.letterSpacing = style.letterSpacing
    overlay.style.textTransform = style.textTransform
    overlay.style.paddingTop = style.paddingTop
    overlay.style.paddingRight = style.paddingRight
    overlay.style.paddingBottom = style.paddingBottom
    overlay.style.paddingLeft = style.paddingLeft
    overlay.style.tabSize = style.tabSize
    overlay.scrollTop = element.scrollTop
    overlay.scrollLeft = element.scrollLeft
  })

  useEffect(() => {
    if (!match) return
    const update = () => {
      if (elementRef.current) setPosition(getMenuPosition(elementRef.current))
    }
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [match])

  // Reads the element's own value, so a reference that was picked in a dialog lands in the text as it is now.
  function insertName(name: string, range: Match) {
    const element = elementRef.current
    if (!element) return
    const nextValue = `${element.value.slice(0, range.start)}{{${name}}}${element.value.slice(range.cursor)}`
    const cursor = range.start + name.length + 4
    onValueChange(nextValue)
    setMatch(null)
    requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(cursor, cursor)
    })
  }

  // Opens the reference editor filled with the reference at start..end, and swaps that text for the edited one.
  // The text is looked up again when the editor returns, in case the value moved while it was open.
  function editReference(start: number, end: number, initial: string) {
    const element = elementRef.current
    if (!element || !requestReference) return
    const token = element.value.slice(start, end)
    requestReference({
      initial,
      insert: (text) => {
        const current = element.value
        const at = current.slice(start, end) === token ? start : current.indexOf(token)
        if (at !== -1) onValueChange(`${current.slice(0, at)}{{${text}}}${current.slice(at + token.length)}`)
      },
    })
  }

  // The field loses focus while the dialog is open, so the range is kept here until the dialog returns a reference.
  function openReference() {
    if (!match || !requestReference) return
    const range = match
    setMatch(null)
    requestReference({ insert: (text) => insertName(text, range) })
  }

  function choose(name: string) {
    if (name === addReferenceEntry) {
      openReference()
      return
    }
    if (match) insertName(name, match)
  }

  // Ctrl+Space opens the menu at the caret with every entry, so a variable or saved response can be inserted without typing.
  function openAtCaret(element: HTMLInputElement | HTMLTextAreaElement) {
    const cursor = element.selectionStart ?? element.value.length
    setMatch({ start: cursor, cursor, prefix: '' })
    setSelectedIndex(0)
    setPosition(getMenuPosition(element))
  }

  function onKeyDown<T extends HTMLInputElement | HTMLTextAreaElement>(
    event: ReactKeyboardEvent<T>,
    userHandler?: (event: ReactKeyboardEvent<T>) => void,
  ) {
    userHandler?.(event)
    if (event.defaultPrevented) return
    if (event.ctrlKey && event.key === ' ') {
      event.preventDefault()
      openAtCaret(event.currentTarget)
      return
    }
    if (!match || !filtered.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setSelectedIndex((current) => (current + direction + filtered.length) % filtered.length)
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      choose(filtered[selectedIndex]?.name ?? filtered[0].name)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setMatch(null)
    }
  }

  function onScroll(element: HTMLInputElement | HTMLTextAreaElement) {
    if (overlayRef.current) {
      overlayRef.current.scrollTop = element.scrollTop
      overlayRef.current.scrollLeft = element.scrollLeft
    }
    if (match) setPosition(getMenuPosition(element))
  }

  return {
    elementRef,
    overlayRef,
    menuId,
    match,
    filtered,
    selectedIndex,
    position,
    syncMatch,
    choose,
    onKeyDown,
    onScroll,
    setMatch,
    openAtCaret,
    editReference,
    canEditReference: Boolean(requestReference),
  }
}

function SuggestionsMenu({
  id,
  items,
  selectedIndex,
  position,
  onChoose,
}: {
  id: string
  items: VariableSuggestion[]
  selectedIndex: number
  position: MenuPosition | null
  onChoose: (name: string) => void
}) {
  const { t } = useTranslation('common')
  if (!items.length || !position) return null
  return createPortal(
    <div id={id} className="variable-suggestions" role="listbox" aria-label={t(COMMON_TEXT.suggestions.variables)} style={position}>
      {items.map((item, index) => (
        <Button
          type="button"
          variant="ghost"
          role="option"
          id={`${id}-option-${index}`}
          aria-selected={index === selectedIndex}
          className={cn(plainButtonClass, 'variable-suggestion', index === selectedIndex && 'variable-suggestion-active')}
          data-testid="variable-field-suggestion"
          key={`${item.scope}-${item.name}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(item.name)}
        >
          {item.name === addReferenceEntry ? (
            <span className="variable-suggestion-name">{t(COMMON_TEXT.references.add)}</span>
          ) : (
            <>
              <span className="variable-suggestion-mark">{'{{'}</span>
              <span className="variable-suggestion-name">{item.name}</span>
              <span className="variable-suggestion-scope">{item.scope}</span>
            </>
          )}
        </Button>
      ))}
    </div>,
    document.body,
  )
}

export function VariableInput({
  value,
  onValueChange,
  suggestions,
  onVariableClick,
  className,
  onFocus,
  onBlur,
  onKeyDown,
  onScroll,
  onPointerDown,
  type = 'text',
  ...props
}: InputProps) {
  const [draft, updateDraft, flushDraft] = useDebouncedEditorValue(value, onValueChange)
  const field = useVariableField(updateDraft, suggestions)
  const masked = type === 'password'
  const labels = useReferenceLabels()
  // The field shows its references as short labels until the user clicks or types in it. Focus alone does not count: it comes back by itself
  // when a dialog closes.
  const [editing, setEditing] = useState(false)
  return (
    <div className={cn('variable-field', 'variable-field-input', field.match && 'variable-field-open')}>
      <Input
        {...props}
        ref={(element) => {
          field.elementRef.current = element
        }}
        type={type}
        className={cn('variable-field-control', masked && 'variable-password-control', className)}
        value={draft}
        onChange={(event) => {
          updateDraft(event.target.value)
          field.syncMatch(event.target)
        }}
        onFocus={(event) => {
          onFocus?.(event)
          field.syncMatch(event.currentTarget)
        }}
        onBlur={(event) => {
          flushDraft()
          onBlur?.(event)
          field.setMatch(null)
          setEditing(false)
        }}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          setEditing(true)
        }}
        onKeyDown={(event) => {
          setEditing(true)
          if (event.ctrlKey && event.key === 'Enter') flushDraft()
          field.onKeyDown(event, onKeyDown)
        }}
        onScroll={(event) => {
          onScroll?.(event)
          field.onScroll(event.currentTarget)
        }}
        role="combobox"
        aria-haspopup="listbox"
        aria-controls={field.menuId}
        aria-activedescendant={field.match && field.filtered.length ? `${field.menuId}-option-${field.selectedIndex}` : undefined}
        aria-autocomplete="list"
        aria-expanded={Boolean(field.match && field.filtered.length)}
      />
      <div ref={field.overlayRef} className="variable-field-overlay variable-input-overlay" aria-hidden="true">
        {renderVariableText(draft, suggestions, (name) => onVariableClick(name, draft), masked, labels, {
          compact: !editing && field.canEditReference,
          onReference: (name, start, end) => field.editReference(start, end, name),
        })}
      </div>
      <SuggestionsMenu
        id={field.menuId}
        items={field.filtered}
        selectedIndex={field.selectedIndex}
        position={field.position}
        onChoose={field.choose}
      />
    </div>
  )
}

export function VariableTextarea({
  value,
  onValueChange,
  suggestions,
  onVariableClick,
  className,
  onFocus,
  onBlur,
  onKeyDown,
  onScroll,
  onPointerDown,
  highlight,
  ...props
}: TextareaProps) {
  const [draft, updateDraft, flushDraft] = useDebouncedEditorValue(value, onValueChange)
  const field = useVariableField(updateDraft, suggestions)
  const labels = useReferenceLabels()
  const [editing, setEditing] = useState(false)
  const options: RenderOptions = {
    compact: !editing && field.canEditReference,
    onReference: (name, start, end) => field.editReference(start, end, name),
  }
  let jsonOffset = 0
  return (
    <div className={cn('variable-field', 'variable-field-textarea', field.match && 'variable-field-open')}>
      <Textarea
        {...props}
        ref={(element) => {
          field.elementRef.current = element
        }}
        className={cn('variable-field-control', 'variable-textarea-control', className)}
        value={draft}
        onChange={(event) => {
          updateDraft(event.target.value)
          field.syncMatch(event.target)
        }}
        onFocus={(event) => {
          onFocus?.(event)
          field.syncMatch(event.currentTarget)
        }}
        onBlur={(event) => {
          flushDraft()
          onBlur?.(event)
          field.setMatch(null)
          setEditing(false)
        }}
        onPointerDown={(event) => {
          onPointerDown?.(event)
          setEditing(true)
        }}
        onKeyDown={(event) => {
          setEditing(true)
          if (event.ctrlKey && event.key === 'Enter') flushDraft()
          field.onKeyDown(event, onKeyDown)
        }}
        onScroll={(event) => {
          onScroll?.(event)
          field.onScroll(event.currentTarget)
        }}
        role="combobox"
        aria-haspopup="listbox"
        aria-controls={field.menuId}
        aria-activedescendant={field.match && field.filtered.length ? `${field.menuId}-option-${field.selectedIndex}` : undefined}
        aria-autocomplete="list"
        aria-expanded={Boolean(field.match && field.filtered.length)}
      />
      <div ref={field.overlayRef} className="variable-field-overlay variable-textarea-overlay" aria-hidden="true">
        {highlight === 'json'
          ? jsonTokens(draft).map((token, index) => {
              const offset = jsonOffset
              jsonOffset += token.text.length
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: tokens are derived from the text and never reorder, so the position is a stable key
                <span key={`${index}-${token.kind}`} className={`code-token--${token.kind}`}>
                  {renderVariableText(token.text, suggestions, (name) => onVariableClick(name, draft), false, labels, {
                    ...options,
                    offset,
                  })}
                </span>
              )
            })
          : renderVariableText(draft, suggestions, (name) => onVariableClick(name, draft), false, labels, options)}
      </div>
      <SuggestionsMenu
        id={field.menuId}
        items={field.filtered}
        selectedIndex={field.selectedIndex}
        position={field.position}
        onChoose={field.choose}
      />
    </div>
  )
}

type VariableUrlFieldProps = CommonProps & {
  className?: string
  readOnly?: boolean
  placeholder?: string
  spellCheck?: boolean
  'aria-label'?: string
  onBlur?: (event: FocusEvent<HTMLDivElement>) => void
}

function getEditableValue(editor: HTMLDivElement): string {
  return Array.from(editor.childNodes)
    .map((node) => (isVariableToken(node) ? (node.dataset.tokenValue ?? node.textContent ?? '') : (node.textContent ?? '')))
    .join('')
}

function hasPlainVariable(editor: HTMLDivElement): boolean {
  const pattern = /\{\{\s*([^{}]+?)\s*\}\}/g
  return Array.from(editor.childNodes).some((node) => {
    if (node.nodeType !== Node.TEXT_NODE) return false
    pattern.lastIndex = 0
    return pattern.test(node.textContent ?? '')
  })
}

function hasRenderedVariable(editor: HTMLDivElement): boolean {
  return Array.from(editor.children).some(isVariableToken)
}

function getEditorNodeLength(node: Node): number {
  return isVariableToken(node) ? (node.dataset.tokenValue?.length ?? node.textContent?.length ?? 0) : (node.textContent?.length ?? 0)
}

function getEditableCaretOffset(editor: HTMLDivElement): number {
  const selection = window.getSelection()
  const anchor = selection?.anchorNode
  if (!selection || !anchor || (!editor.contains(anchor) && anchor !== editor)) return getEditableValue(editor).length
  let offset = 0
  if (anchor === editor) {
    for (let index = 0; index < Math.min(selection.anchorOffset, editor.childNodes.length); index += 1)
      offset += getEditorNodeLength(editor.childNodes[index])
    return offset
  }
  for (const child of Array.from(editor.childNodes)) {
    if (child === anchor) return offset + (child.nodeType === Node.TEXT_NODE ? selection.anchorOffset : 0)
    if (child.contains(anchor)) return offset
    offset += getEditorNodeLength(child)
  }
  return offset
}

function setEditableCaretOffset(editor: HTMLDivElement, requestedOffset: number) {
  const selection = window.getSelection()
  if (!selection) return
  const offset = Math.max(0, requestedOffset)
  const children = Array.from(editor.childNodes)
  let consumed = 0
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]
    const length = getEditorNodeLength(child)
    if (child.nodeType === Node.TEXT_NODE) {
      if (offset <= consumed + length) {
        const range = document.createRange()
        range.setStart(child, Math.max(0, Math.min(length, offset - consumed)))
        range.collapse(true)
        selection.removeAllRanges()
        selection.addRange(range)
        return
      }
    } else if (isVariableToken(child)) {
      if (offset <= consumed) {
        const range = document.createRange()
        range.setStartBefore(child)
        range.collapse(true)
        selection.removeAllRanges()
        selection.addRange(range)
        return
      }
      if (offset < consumed + length || offset === consumed + length) {
        const range = document.createRange()
        range.setStartAfter(child)
        range.collapse(true)
        selection.removeAllRanges()
        selection.addRange(range)
        return
      }
    }
    consumed += length
  }
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
}

function adjacentVariableToken(editor: HTMLDivElement, selection: Selection, direction: 'backward' | 'forward'): HTMLElement | null {
  if (!selection.isCollapsed) return null
  const anchor = selection.anchorNode
  if (!anchor) return null
  let childIndex = -1
  if (anchor === editor) {
    childIndex = direction === 'backward' ? selection.anchorOffset - 1 : selection.anchorOffset
  } else if (anchor.parentNode === editor && anchor.nodeType === Node.TEXT_NODE) {
    const textLength = anchor.textContent?.length ?? 0
    if (direction === 'backward' && selection.anchorOffset === 0) childIndex = Array.prototype.indexOf.call(editor.childNodes, anchor) - 1
    if (direction === 'forward' && selection.anchorOffset === textLength)
      childIndex = Array.prototype.indexOf.call(editor.childNodes, anchor) + 1
  }
  const candidate = editor.childNodes[childIndex]
  return isVariableToken(candidate) ? candidate : null
}

function renderEditableVariables(editor: HTMLDivElement, value: string, suggestions: VariableSuggestion[], labels: ReferenceLabels) {
  const knownNames = new Set(suggestions.map((item) => item.name))
  const tokens = /\{\{\s*([^{}]+?)\s*\}\}/g
  const parts: Node[] = []
  let cursor = 0
  for (let match = tokens.exec(value); match; match = tokens.exec(value)) {
    const name = match[1].trim()
    if (match.index > cursor) parts.push(document.createTextNode(value.slice(cursor, match.index)))
    const known = knownNames.has(name) || (isResponseReference(name) && !isBrokenReference(name, suggestions))
    const token = document.createElement('span')
    token.className = cn('variable-token', 'variable-url-token', !known && 'variable-token-missing')
    token.contentEditable = 'false'
    token.dataset.variableToken = 'true'
    token.dataset.tokenValue = match[0]
    token.title = tokenTitle(name, suggestions, labels)
    token.textContent = isResponseReference(name) ? referenceLabel(name, labels.requestName) : `{{${name}}}`
    parts.push(token)
    cursor = match.index + match[0].length
  }
  if (cursor < value.length) parts.push(document.createTextNode(value.slice(cursor)))
  editor.replaceChildren(...parts)
}

export function VariableUrlField({
  value,
  onValueChange,
  suggestions,
  onVariableClick,
  className,
  readOnly = false,
  placeholder,
  spellCheck = false,
  'aria-label': ariaLabel,
  onBlur,
}: VariableUrlFieldProps) {
  const [draft, updateDraft, flushDraft] = useDebouncedEditorValue(value, onValueChange)
  const labels = useReferenceLabels()
  const editorRef = useRef<HTMLDivElement>(null)
  const suggestionKey = JSON.stringify(suggestions.map(({ name, scope, value, secret }) => [name, scope, value, secret]))
  const previousSuggestionKey = useRef<string | null>(null)
  const menuId = useId()
  const [match, setMatch] = useState<Match | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const requestReference = useContext(VariableReferenceContext)
  const filtered = (() => {
    if (!match) return []
    const matching = suggestions.filter((item) => item.name.toLowerCase().startsWith(match.prefix.toLowerCase())).slice(0, maxSuggestions)
    return requestReference && !match.prefix ? [...matching, { name: addReferenceEntry, scope: '' }] : matching
  })()

  function updateSuggestions(editor: HTMLDivElement) {
    const nextValue = getEditableValue(editor)
    const nextMatch = getMatch(nextValue, getEditableCaretOffset(editor))
    setMatch(nextMatch)
    setSelectedIndex(0)
    if (nextMatch) setPosition(getMenuPosition(editor))
  }

  function syncFromEditor(editor: HTMLDivElement) {
    const nextValue = getEditableValue(editor)
    const caretOffset = getEditableCaretOffset(editor)
    if (!nextValue && editor.childNodes.length) {
      editor.replaceChildren()
      setEditableCaretOffset(editor, 0)
    } else if (hasPlainVariable(editor)) {
      renderEditableVariables(editor, nextValue, suggestions, labels)
      setEditableCaretOffset(editor, caretOffset)
    }
    updateDraft(nextValue)
    const nextMatch = getMatch(nextValue, caretOffset)
    setMatch(nextMatch)
    setSelectedIndex(0)
    if (nextMatch) setPosition(getMenuPosition(editor))
  }

  useLayoutEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    const suggestionsChanged = previousSuggestionKey.current !== suggestionKey
    const needsRender =
      getEditableValue(editor) !== draft || (suggestionsChanged && (hasPlainVariable(editor) || hasRenderedVariable(editor)))
    previousSuggestionKey.current = suggestionKey
    if (!needsRender) return
    const isFocused = document.activeElement === editor
    const caretOffset = getEditableCaretOffset(editor)
    renderEditableVariables(editor, draft, suggestions, labels)
    if (isFocused) setEditableCaretOffset(editor, caretOffset)
  }, [draft, suggestionKey, suggestions, labels])

  useEffect(() => {
    if (!match) return
    const update = () => {
      if (editorRef.current) setPosition(getMenuPosition(editorRef.current))
    }
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [match])

  // Reads the editor's own value, so a reference picked in a dialog lands in the text as it is now.
  function insertSuggestion(name: string, range: Match) {
    const editor = editorRef.current
    if (!editor) return
    const currentValue = getEditableValue(editor)
    const nextValue = `${currentValue.slice(0, range.start)}{{${name}}}${currentValue.slice(range.cursor)}`
    const caretOffset = range.start + name.length + 4
    renderEditableVariables(editor, nextValue, suggestions, labels)
    editor.focus()
    setEditableCaretOffset(editor, caretOffset)
    updateDraft(nextValue)
    setMatch(null)
  }

  function openReference() {
    if (!match || !requestReference) return
    const range = match
    setMatch(null)
    requestReference({ insert: (text) => insertSuggestion(text, range) })
  }

  // Opens the reference editor filled with the token's reference, and swaps that token for the edited one. The token is found again by its
  // position in the value when the editor returns.
  function editReference(editor: HTMLDivElement, token: HTMLElement, name: string) {
    if (!requestReference) return
    const text = token.dataset.tokenValue ?? ''
    let start = 0
    for (const child of Array.from(editor.childNodes)) {
      if (child === token) break
      start += getEditorNodeLength(child)
    }
    requestReference({
      initial: name,
      insert: (reference) => {
        const current = getEditableValue(editor)
        const at = current.slice(start, start + text.length) === text ? start : current.indexOf(text)
        if (at === -1) return
        const nextValue = `${current.slice(0, at)}{{${reference}}}${current.slice(at + text.length)}`
        renderEditableVariables(editor, nextValue, suggestions, labels)
        updateDraft(nextValue)
      },
    })
  }

  function chooseSuggestion(name: string) {
    if (name === addReferenceEntry) {
      openReference()
      return
    }
    if (match) insertSuggestion(name, match)
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const editor = editorRef.current
    if (!editor) return
    if (event.ctrlKey && event.key === 'Enter') flushDraft()
    if (event.ctrlKey && event.key === ' ') {
      event.preventDefault()
      const offset = getEditableCaretOffset(editor)
      setMatch({ start: offset, cursor: offset, prefix: '' })
      setSelectedIndex(0)
      setPosition(getMenuPosition(editor))
      return
    }
    if (match && filtered.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setSelectedIndex((current) => (current + direction + filtered.length) % filtered.length)
      return
    }
    if (match && filtered.length && (event.key === 'Enter' || event.key === 'Tab')) {
      event.preventDefault()
      chooseSuggestion(filtered[selectedIndex]?.name ?? filtered[0].name)
      return
    }
    if (event.key === 'Escape' && match) {
      event.preventDefault()
      setMatch(null)
      return
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      const selection = window.getSelection()
      const token = selection && adjacentVariableToken(editor, selection, event.key === 'Backspace' ? 'backward' : 'forward')
      if (token) {
        event.preventDefault()
        const currentOffset = getEditableCaretOffset(editor)
        const deletedLength = getEditorNodeLength(token)
        token.remove()
        const nextValue = getEditableValue(editor)
        const caretOffset = event.key === 'Backspace' ? Math.max(0, currentOffset - deletedLength) : currentOffset
        setEditableCaretOffset(editor, caretOffset)
        updateDraft(nextValue)
        setMatch(getMatch(nextValue, caretOffset))
      }
      return
    }
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault()
      flushDraft()
      editor.closest('form')?.requestSubmit()
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault()
    const editor = editorRef.current
    if (!editor) return
    const selection = window.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    if (!range || (!editor.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== editor)) return
    const text = event.clipboardData.getData('text/plain').replace(/[\r\n]+/g, ' ')
    range.deleteContents()
    const textNode = document.createTextNode(text)
    range.insertNode(textNode)
    range.setStartAfter(textNode)
    range.collapse(true)
    selection?.removeAllRanges()
    selection?.addRange(range)
    syncFromEditor(editor)
  }

  return (
    <>
      <div
        ref={editorRef}
        className={cn('variable-url-editor', 'url-input', className)}
        role="combobox"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-controls={menuId}
        aria-activedescendant={match && filtered.length ? `${menuId}-option-${selectedIndex}` : undefined}
        aria-autocomplete="list"
        aria-expanded={Boolean(match && filtered.length)}
        aria-readonly={readOnly}
        contentEditable={!readOnly}
        suppressContentEditableWarning
        spellCheck={spellCheck}
        data-placeholder={placeholder}
        onInput={(event) => syncFromEditor(event.currentTarget)}
        onFocus={(event) => updateSuggestions(event.currentTarget)}
        onBlur={(event) => {
          flushDraft()
          onBlur?.(event)
          setMatch(null)
        }}
        onClick={(event) => {
          if (!(event.target instanceof Element)) return
          const token = event.target.closest<HTMLElement>('[data-variable-token="true"]')
          if (!token) return
          const name = (token.dataset.tokenValue ?? '').match(/^\{\{\s*([^{}]+?)\s*\}\}$/)?.[1]?.trim()
          if (!name) return
          if (!isResponseReference(name)) onVariableClick(name, getEditableValue(event.currentTarget))
          else editReference(event.currentTarget, token, name)
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
      />
      <SuggestionsMenu id={menuId} items={filtered} selectedIndex={selectedIndex} position={position} onChoose={chooseSuggestion} />
    </>
  )
}
