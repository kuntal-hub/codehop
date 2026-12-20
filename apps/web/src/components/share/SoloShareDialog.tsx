import { useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Codicon } from '@/components/Codicon'
import { NameField } from '@/components/NameField'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { ensureName } from '@/lib/session'
import { cancelSoloShare, shareSoloAsRoom } from '@/lib/solo/soloSession'
import { usePrefs } from '@/store/prefs'
import { useTabs } from '@/store/tabs'

/** Solo's Share: makes a new room with a copy of the solo tabs, then goes there. */
export function SoloShareDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open={open}
      // Closing while the room is on its way cancels the share: nothing changes.
      onOpenChange={(next) => {
        if (!next && busy) cancelSoloShare()
        onOpenChange(next)
      }}
      title="Share as room"
      description="A new room gets a copy of your tabs. Your solo workspace stays as it is."
      testId="solo-share-dialog"
    >
      {open && (
        <ShareForm
          busy={busy}
          setBusy={setBusy}
          close={() => {
            onOpenChange(false)
          }}
        />
      )}
    </Dialog>
  )
}

function ShareForm({
  busy,
  setBusy,
  close,
}: {
  busy: boolean
  setBusy: (busy: boolean) => void
  close: () => void
}) {
  const navigate = useNavigate()
  const tabCount = useTabs((s) => s.tabs.length)
  // Asked only when no name is saved yet (solo itself needs none).
  const [askName] = useState(() => usePrefs.getState().displayName === null)
  const [nameDraft, setNameDraft] = useState('')
  const [nameError, setNameError] = useState(false)

  async function share() {
    const named = ensureName(nameDraft)
    setNameError(!named)
    if (!named) return
    setBusy(true)
    // Runs as the room is joined, in the same update that leaves solo: the dialog never shows
    // over the room, and the room page takes over at once.
    const result = await shareSoloAsRoom((code) => {
      setBusy(false)
      close()
      void navigate(`/room/${code}`)
    })
    if (result.ok) return
    setBusy(false)
    if (result.message !== null) toast.error(result.message)
    close()
  }

  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <p data-testid="solo-share-count">
        {tabCount === 1 ? '1 tab' : `${String(tabCount)} tabs`} will be in the room.
      </p>
      {askName && (
        <div>
          <NameField
            draft={nameDraft}
            setDraft={(v) => {
              setNameDraft(v)
              setNameError(false)
            }}
            autoFocus
            onSubmit={() => {
              if (!busy) void share()
            }}
          />
          {nameError && (
            <p className="text-error mt-1 text-xs" role="alert">
              Please enter your name first.
            </p>
          )}
        </div>
      )}
      <Button size="touch" disabled={busy} onClick={() => void share()}>
        <Codicon
          name={busy ? 'loading' : 'live-share'}
          className={busy ? 'codicon-modifier-spin' : undefined}
        />
        {busy ? 'Creating the room…' : 'Create room'}
      </Button>
      {busy && (
        <Button size="touch" variant="secondary" onClick={cancelSoloShare}>
          Cancel
        </Button>
      )}
    </div>
  )
}
