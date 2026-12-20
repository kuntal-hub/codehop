import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initInstall } from './lib/install'
import { initSystemNotifications } from './lib/notifications/system'
import { initTheme } from './store/prefs'
import './index.css'

initTheme()
initInstall()
initSystemNotifications()
// The session (control socket, wake-up ping) is started by the pages that need a server;
// `/solo` never does.

const root = document.getElementById('root')
if (!root) throw new Error('#root missing')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
