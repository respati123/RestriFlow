import { createContext } from 'react'

// What the reference editor is asked to build. insert gets the text between the braces, such as response.login.raw, and copies it somewhere.
// saveVariable instead saves the reference as the value of a variable the user names in the editor.
// requestId preselects a saved response to read from; without it, the editor offers every request except the one being edited.
// initial is an existing reference, such as response.login.body.$.id, to edit: the editor opens filled with it.
export type ReferenceEditRequest = { insert?: (text: string) => void; saveVariable?: boolean; requestId?: string; initial?: string }

export type ReferenceRequest = (request: ReferenceEditRequest) => void

// Null where no reference editor is mounted, so the fields hide the entry that opens it.
export const VariableReferenceContext = createContext<ReferenceRequest | null>(null)

// The name of a request by id, so a field can show "Login" instead of the id inside a reference. Unknown ids give undefined.
export const ReferenceNamesContext = createContext<(requestId: string) => string | undefined>(() => undefined)
