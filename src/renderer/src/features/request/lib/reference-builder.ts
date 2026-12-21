import { parseJsonPath, type ReferenceTrigger, splitReference } from '@/lib/response-references'
import type { ApiNode } from '@/shared/models/api-node.model'

export type ResponseAttribute = 'body' | 'raw' | 'header' | 'url'
export type RequestAttribute = 'name' | 'folder' | 'url' | 'query' | 'header'

// What the reference dialog chose. Body takes a JSON path that starts with $, header and query take a name.
export type ReferenceDraft =
  | { source: 'response'; requestId: string; attribute: ResponseAttribute; key: string }
  | { source: 'request'; attribute: RequestAttribute; key: string }

export type RequestOption = { id: string; name: string; method: string; folder: string }

const maxArrayItems = 5
const plainKey = /^[A-Za-z_][A-Za-z0-9_-]*$/

// The reference name without braces or trigger, such as response.login.body.$.data.id.
export function referenceName(draft: ReferenceDraft): string {
  if (draft.source === 'request') {
    const keyed = draft.attribute === 'query' || draft.attribute === 'header'
    return keyed ? `request.${draft.attribute}.${draft.key}` : `request.${draft.attribute}`
  }
  if (draft.attribute === 'body') return `response.${draft.requestId}.body.${draft.key}`
  if (draft.attribute === 'header') return `response.${draft.requestId}.header.${draft.key}`
  return `response.${draft.requestId}.${draft.attribute}`
}

// The text between the braces: the name plus the trigger option, when it is not the default.
export function referenceText(name: string, trigger: ReferenceTrigger): string {
  if (trigger.kind === 'never') return name
  if (trigger.kind === 'noHistory') return `${name}|trigger=noHistory`
  return `${name}|trigger=expired,maxAge=${trigger.maxAgeSeconds}`
}

const responseAttributes: readonly ResponseAttribute[] = ['body', 'raw', 'header', 'url']
const requestAttributes: readonly RequestAttribute[] = ['name', 'folder', 'url', 'query', 'header']

function isAttribute<T extends string>(attributes: readonly T[], value: string): value is T {
  return attributes.some((attribute) => attribute === value)
}

// The reverse of referenceName and referenceText: what the dialog shows for an existing reference, such as
// response.login.body.$.id|trigger=noHistory. Undefined when the text is not one the dialog can build.
export function parseReference(text: string): { draft: ReferenceDraft; trigger: ReferenceTrigger } | undefined {
  let parsed: ReturnType<typeof splitReference>
  try {
    parsed = splitReference(text)
  } catch {
    return undefined
  }
  const parts = parsed.name.split('.')
  if (parts[0] === 'response') {
    const [, requestId = '', attribute = '', ...key] = parts
    if (!requestId || !isAttribute(responseAttributes, attribute)) return undefined
    return { draft: { source: 'response', requestId, attribute, key: key.join('.') }, trigger: parsed.trigger }
  }
  if (parts[0] === 'request') {
    const [, attribute = '', ...key] = parts
    if (!isAttribute(requestAttributes, attribute)) return undefined
    return { draft: { source: 'request', attribute, key: key.join('.') }, trigger: parsed.trigger }
  }
  return undefined
}

// One step down the saved body: the full path to click, and a label that marks objects {} and arrays [].
export type PathSuggestion = { path: string; label: string }

function isContainer(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function suggestion(path: string, segment: string, value: unknown): PathSuggestion {
  return { path, label: Array.isArray(value) ? `${segment} []` : isContainer(value) ? `${segment} {}` : segment }
}

// The direct children of a value. Keys that the path syntax cannot read are skipped, so every suggestion resolves.
function childrenOf(value: unknown, path: string): PathSuggestion[] {
  if (Array.isArray(value)) return value.slice(0, maxArrayItems).map((item, index) => suggestion(`${path}[${index}]`, `[${index}]`, item))
  if (!isContainer(value)) return []
  return Object.entries(value)
    .filter(([key]) => plainKey.test(key))
    .map(([key, item]) => suggestion(`${path}.${key}`, key, item))
}

// The value at a path such as $.data.items[0], or undefined when the path does not lead anywhere.
function valueAt(root: unknown, path: string): { value: unknown } | undefined {
  let steps: ReturnType<typeof parseJsonPath>
  try {
    steps = parseJsonPath(path)
  } catch {
    return undefined
  }
  let value = root
  for (const step of steps) {
    if ('key' in step) {
      if (!isContainer(value) || Array.isArray(value) || !Object.hasOwn(value, step.key)) return undefined
      value = (value as Record<string, unknown>)[step.key]
    } else {
      if (!Array.isArray(value) || step.index >= value.length) return undefined
      value = value[step.index]
    }
  }
  return { value }
}

// The next step of the path being typed, as a tree: a path that reaches an object or array offers its children, and a partly typed
// name offers the matching siblings. So $ offers $.data, $.data offers $.data.id, and so on.
export function bodyPathSuggestions(body: string, typed: string): PathSuggestion[] {
  let root: unknown
  try {
    root = JSON.parse(body)
  } catch {
    return []
  }
  const text = typed.trim()
  if (text === '') return childrenOf(root, '$')
  const exact = valueAt(root, text)
  if (exact && isContainer(exact.value)) return childrenOf(exact.value, text)
  const cut = Math.max(text.lastIndexOf('.'), text.lastIndexOf('['))
  const parent = cut > 0 ? valueAt(root, text.slice(0, cut)) : undefined
  if (!parent) return []
  return childrenOf(parent.value, text.slice(0, cut)).filter((item) => item.path.startsWith(text) && item.path !== text)
}

// Every request in the workspace except the one being edited, with its folder path for the picker.
export function requestOptions(tree: ApiNode[], excludeId: string): RequestOption[] {
  const options: RequestOption[] = []
  const walk = (nodes: ApiNode[], folder: string) => {
    for (const node of nodes) {
      if (node.kind === 'folder') walk(node.children, folder ? `${folder}/${node.name}` : node.name)
      else if (node.id !== excludeId) options.push({ id: node.id, name: node.name, method: node.method, folder })
    }
  }
  walk(tree, '')
  return options
}

// The picker lists at most this many requests, so a very large workspace does not render hundreds of rows.
export const REQUEST_PICKER_LIMIT = 100

type Searchable = { name: string; method: string; folder: string }

// Every word of the query must appear in "folder method name". A match in the name ranks first, and tree order breaks ties.
export function filterRequestOptions<T extends Searchable>(options: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return options
  const ranked: { option: T; rank: number }[] = []
  for (const option of options) {
    const name = option.name.toLowerCase()
    if (!words.every((word) => `${option.folder} ${option.method} ${name}`.toLowerCase().includes(word))) continue
    const inName = words.every((word) => name.includes(word))
    ranked.push({ option, rank: inName ? (name.startsWith(words[0] ?? '') ? 0 : 1) : 2 })
  }
  return ranked.sort((a, b) => a.rank - b.rank).map((item) => item.option)
}

// Splits text into plain and matching pieces, so the picker can highlight the words of the query.
export function matchSegments(text: string, query: string): { text: string; match: boolean }[] {
  const words = query.split(/\s+/).filter(Boolean)
  if (words.length === 0) return [{ text, match: false }]
  const pattern = new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  // A capture group puts the matches at the odd positions.
  return text
    .split(pattern)
    .map((part, index) => ({ text: part, match: index % 2 === 1 }))
    .filter((segment) => segment.text !== '')
}
