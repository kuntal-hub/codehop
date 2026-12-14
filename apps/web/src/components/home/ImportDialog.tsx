import { TAB_LANGUAGES, formatRoomCode, type RoomExport } from '@codeshare/shared'
import { useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { TabIcon } from '@/components/editor/TabIcon'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'

/** Preview of an export before creating a room from it (§10). */
export function ImportDialog({
  data,
  onOpenChange,
  onCreate,
}: {
  data: RoomExport | null
  onOpenChange: (open: boolean) => void
  onCreate: (includeChat: boolean) => void
}) {
  const [includeChat, setIncludeChat] = useState(true)
  const chatCount = data?.messages.filter((m) => m.system !== true).length ?? 0

  return (
    <Dialog
      open={data !== null}
      onOpenChange={onOpenChange}
      title="Create a room from an export"
      description={
        data
          ? `From room ${formatRoomCode(data.roomCode)}, exported ${new Date(data.exportedAt).toLocaleString()}.`
          : undefined
      }
      testId="import-dialog"
    >
      {data && (
        <div className="flex flex-col gap-4 text-[13px]">
          <div>
            <h3 className="section-title mb-1">
              {data.tabs.length === 1 ? '1 tab' : `${String(data.tabs.length)} tabs`}
            </h3>
            {data.tabs.length === 0 ? (
              <p className="text-muted">No tabs.</p>
            ) : (
              <ul className="flex flex-col gap-0.5" data-testid="import-tabs">
                {data.tabs.map((tab, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <TabIcon name={tab.title} language={tab.language} />
                    <span className="truncate">{tab.title}</span>
                    <span className="text-muted ml-auto shrink-0 text-xs">
                      {TAB_LANGUAGES[tab.language].label}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeChat && chatCount > 0}
              disabled={chatCount === 0}
              onChange={(e) => {
                setIncludeChat(e.target.checked)
              }}
              data-testid="import-include-chat"
            />
            {chatCount === 0
              ? 'No chat history in this export'
              : `Include chat history (${String(chatCount)} ${chatCount === 1 ? 'message' : 'messages'})`}
          </label>
          <Button
            size="touch"
            onClick={() => {
              onCreate(includeChat && chatCount > 0)
            }}
          >
            <Codicon name="add" />
            Create room
          </Button>
        </div>
      )}
    </Dialog>
  )
}
