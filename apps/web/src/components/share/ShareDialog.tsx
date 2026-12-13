import { formatRoomCode } from '@codeshare/shared'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { copyWithToast } from '@/lib/clipboard'
import { roomLink } from '@/lib/config'
import { QrCode } from './QrCode'

/** In-room Share (§5): QR code of the link, the code, and copy buttons. */
export function ShareDialog({
  code,
  open,
  onOpenChange,
}: {
  code: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const link = roomLink(code)
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Invite people"
      description="Scan the QR code, open the link, or type the code on the home screen."
      testId="share-dialog"
    >
      <div className="flex flex-col items-center gap-4">
        {open && <QrCode text={link} className="size-56 rounded-[3px]" />}
        <p
          className="text-fg-strong font-mono text-3xl tracking-widest"
          data-testid="share-code"
          aria-label={`Room code ${code.split('').join(' ')}`}
        >
          {formatRoomCode(code)}
        </p>
        <p className="text-muted max-w-full truncate text-xs" data-testid="share-link">
          {link}
        </p>
        <div className="flex w-full gap-2">
          <Button
            size="touch"
            className="flex-1"
            onClick={() => void copyWithToast(link, 'Room link copied')}
          >
            <Codicon name="link" />
            Copy link
          </Button>
          <Button
            size="touch"
            variant="secondary"
            className="flex-1"
            onClick={() => void copyWithToast(formatRoomCode(code), 'Room code copied')}
          >
            <Codicon name="copy" />
            Copy code
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
