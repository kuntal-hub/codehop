import { createContext } from 'react'

/**
 * Closes the sheet around a component. It can be given what to do once the sheet is gone (e.g.
 * focus the message box, which an open sheet would take back).
 */
export const SheetClose = createContext<(then?: () => void) => void>(() => undefined)
