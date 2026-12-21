import { Check, ChevronDown, Search, X } from 'lucide-react'
import { Fragment, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REFERENCE_EDIT_TEXT } from '@/features/request/constants/reference-edit-text.constants'
import { REQUEST_TEST_IDS } from '@/features/request/constants/request-test-ids.constants'
import { filterRequestOptions, matchSegments, REQUEST_PICKER_LIMIT } from '@/features/request/lib/reference-builder'
import { plainButtonClass } from '@/shared/components/plain-button'
import { Button, Input, MethodTag, ScrollArea } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'

const ids = REQUEST_TEST_IDS.referenceEdit
const text = REFERENCE_EDIT_TEXT.picker

// The library Button wraps its content in one span, so the layout has to target that span to reach the content.
// The library CSS is not in a cascade layer and sets display and gap on it, so those two need "!".
const triggerLabel = '[&>span]:w-full [&>span]:min-w-0'
const rowLabel = `${triggerLabel} [&>span]:grid! [&>span]:grid-cols-[auto_minmax(0,1fr)_auto_auto] [&>span]:gap-2! [&>span]:text-left`

export type RequestPickerOption = { value: string; name: string; method: string; folder: string }

function Highlight({ text: content, query }: { text: string; query: string }) {
  return (
    <>
      {matchSegments(content, query).map((segment, index) =>
        segment.match ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one string never reorder
          <mark key={index} className="bg-transparent font-bold text-primary-foreground">
            {segment.text}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one string never reorder
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  )
}

// A request picker with a search box. Every grid here has an explicit minmax(0,1fr) column, because a nowrap name would otherwise stretch the auto column past the dialog. The list opens inline under the field, because a floating list inside a modal dialog loses focus and clicks.
// shortcut: built from library parts because the UI library has no combobox yet; move it into the library when a second place needs one.
export function RequestPicker({
  id,
  options,
  value,
  open,
  onOpenChange,
  onChange,
}: {
  id: string
  options: RequestPickerOption[]
  value: string
  // Controlled, so the dialog around it can keep Escape for closing this list first.
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('request')
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const results = filterRequestOptions(options, query)
  const shown = results.slice(0, REQUEST_PICKER_LIMIT)
  const selected = options.find((option) => option.value === value)
  const activeId = shown[active] ? `${listId}-option-${active}` : undefined

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (open && activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, activeId])

  function openPicker() {
    setQuery('')
    setActive(
      Math.min(
        Math.max(
          0,
          options.findIndex((option) => option.value === value),
        ),
        REQUEST_PICKER_LIMIT - 1,
      ),
    )
    onOpenChange(true)
  }

  function close() {
    onOpenChange(false)
    document.getElementById(id)?.focus()
  }

  function choose(next: string) {
    onChange(next)
    close()
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const last = shown.length - 1
    if (event.key === 'ArrowDown') setActive(Math.min(active + 1, last))
    else if (event.key === 'ArrowUp') setActive(Math.max(active - 1, 0))
    else if (event.key === 'Home') setActive(0)
    else if (event.key === 'End') setActive(Math.max(last, 0))
    else if (event.key === 'Enter') {
      const option = shown[active]
      if (option) choose(option.value)
    } else if (event.key === 'Escape') close()
    else if (event.key === 'Tab') onOpenChange(false)
    else return
    // Enter would otherwise submit the dialog's form.
    if (event.key !== 'Tab') event.preventDefault()
  }

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
      <Button
        id={id}
        type="button"
        variant="secondary"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid={ids.request}
        className={cn(triggerLabel, 'w-full min-w-0 justify-start font-normal')}
        onClick={() => (open ? close() : openPicker())}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' || open) return
          event.preventDefault()
          openPicker()
        }}
      >
        {selected ? (
          <>
            <MethodTag method={selected.method} />
            <span className="min-w-0 flex-1 truncate text-left">{selected.name}</span>
            <span className="min-w-0 max-w-[40%] truncate text-muted-foreground text-xs">{selected.folder}</span>
          </>
        ) : (
          <span className="flex-1 text-left text-muted-foreground">{t(text.choose)}</span>
        )}
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Button>

      {open && (
        <div
          data-testid={ids.requestPanel}
          className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 rounded-lg border border-border bg-card p-2"
        >
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
            <Search aria-hidden className="size-4 text-muted-foreground" />
            <Input
              ref={inputRef}
              role="combobox"
              aria-expanded
              aria-controls={shown.length > 0 ? listId : undefined}
              aria-activedescendant={activeId}
              aria-label={t(text.search)}
              placeholder={t(text.search)}
              autoComplete="off"
              data-testid={ids.requestSearch}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setActive(0)
              }}
              onKeyDown={onSearchKeyDown}
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t(text.clear)}
                data-testid={ids.requestClear}
                onClick={() => {
                  setQuery('')
                  setActive(0)
                  inputRef.current?.focus()
                }}
              >
                <X aria-hidden className="size-4" />
              </Button>
            )}
          </div>
          <div role="status" className="px-1 text-muted-foreground text-xs">
            {query ? t(text.count, { shown: results.length, total: options.length }) : t(text.total, { total: options.length })}
          </div>
          {shown.length > 0 ? (
            // Radix wraps the content in a display:table box that grows to the longest name, so force it back to block to let names truncate.
            <ScrollArea type="auto" className="max-h-60 [&_[data-radix-scroll-area-viewport]>div]:block!">
              <div id={listId} role="listbox" aria-label={t(REFERENCE_EDIT_TEXT.fields.request)} className="grid grid-cols-[minmax(0,1fr)]">
                {shown.map((option, index) => (
                  <Fragment key={option.value}>
                    {query === '' && shown[index - 1]?.folder !== option.folder && (
                      <div role="presentation" className="px-2 pt-2 pb-1 font-bold text-muted-foreground text-xs uppercase tracking-wider">
                        {option.folder || t(text.root)}
                      </div>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      role="option"
                      id={`${listId}-option-${index}`}
                      aria-selected={option.value === value}
                      data-testid={ids.requestOption}
                      className={cn(plainButtonClass, rowLabel, 'w-full min-w-0 px-2 py-1.5 text-xs', index === active && 'bg-primary/15')}
                      // Keep the focus in the search box while the pointer picks a row.
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(option.value)}
                    >
                      <MethodTag method={option.method} />
                      <span className="truncate">
                        <Highlight text={option.name} query={query} />
                      </span>
                      <span className="truncate text-muted-foreground">{query && <Highlight text={option.folder} query={query} />}</span>
                      {option.value === value ? (
                        <Check aria-hidden className="size-4 text-primary-foreground" />
                      ) : (
                        <span aria-hidden className="size-4" />
                      )}
                    </Button>
                  </Fragment>
                ))}
              </div>
            </ScrollArea>
          ) : (
            <div className="px-1 py-2 text-muted-foreground text-xs">
              {options.length === 0 ? t(text.noRequests) : t(text.noMatch, { query: query.trim() })}
            </div>
          )}
          {results.length > shown.length && (
            <div className="px-1 text-muted-foreground text-xs">{t(text.more, { limit: REQUEST_PICKER_LIMIT })}</div>
          )}
        </div>
      )}
    </div>
  )
}
