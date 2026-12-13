import { Codicon } from '@/components/Codicon'

/** Editor group: tab strip plus editor. Shared editor tabs arrive in phase 3. */
export function EditorArea() {
  return (
    <section className="bg-editor flex h-full flex-col" aria-label="Editor">
      <div className="bg-tabs flex h-[35px] shrink-0 items-stretch">
        <button
          type="button"
          disabled
          aria-label="New tab"
          className="text-tab-fg flex w-9 items-center justify-center disabled:opacity-50"
        >
          <Codicon name="add" />
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 select-none">
        <img src="/favicon.svg" alt="" className="size-24 opacity-10 grayscale" />
        <p className="text-muted text-xs">No open tabs</p>
      </div>
    </section>
  )
}
