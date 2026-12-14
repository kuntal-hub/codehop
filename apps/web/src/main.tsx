import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initInstall } from './lib/install'
import { startSession } from './lib/session'
import { initTheme } from './store/prefs'
import './index.css'

initTheme()
initInstall()
startSession()

const root = document.getElementById('root')
if (!root) throw new Error('#root missing')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
