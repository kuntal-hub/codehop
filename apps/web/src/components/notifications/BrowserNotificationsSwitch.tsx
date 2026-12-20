import { useBrowserNotifications } from '@/lib/notifications/useBrowserNotifications'

export function BrowserNotificationsSwitch({ id }: { id: string }) {
  const { checked, toggle, hint } = useBrowserNotifications()
  return (
    <div className="flex flex-col gap-0.5">
      <label className="flex items-center gap-2 text-xs" htmlFor={id}>
        <input
          id={id}
          data-testid={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => {
            toggle(e.target.checked)
          }}
        />
        Browser notifications
      </label>
      {hint !== null && <p className="text-muted pl-5 text-[11px]">{hint}</p>}
    </div>
  )
}
