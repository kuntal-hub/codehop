import { toast } from 'sonner'

/** Copies text, never throws. Returns whether it worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Copies text and shows a toast either way. */
export async function copyWithToast(text: string, what = 'Copied'): Promise<void> {
  if (await copyText(text)) toast.success(what)
  else toast.error('Could not copy. Your browser blocked clipboard access.')
}
