import { usePrefs } from '@/store/prefs'
import { CONTROL_URL } from './config'
import { ControlClient } from './control/ControlClient'
import { getClientId } from './identity'

/** The app's single /control connection. */
export const control = new ControlClient({
  url: CONTROL_URL,
  hello: () => ({
    type: 'hello',
    clientId: getClientId(),
    name: usePrefs.getState().displayName ?? 'Guest',
  }),
})
