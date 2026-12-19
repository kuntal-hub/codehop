import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initInstall } from './lib/install'
import { initTheme } from './store/prefs'
import './index.css'

initTheme()
initInstall()
// The session (control socket, wake-up ping) is started by the pages that need a server;
// `/solo` never does.

const root = document.getElementById('root')
if (!root) throw new Error('#root missing')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
