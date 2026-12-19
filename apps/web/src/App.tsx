import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { Toaster } from 'sonner'
import { InstallDialog } from '@/components/InstallDialog'
import { NavigationRequests } from '@/components/NavigationRequests'
import { TooltipProvider } from '@/components/ui/tooltip'
import { HomePage } from '@/pages/HomePage'
import { JoinLinkPage } from '@/pages/JoinLinkPage'
import { RoomPage } from '@/pages/RoomPage'
import { SoloPage } from '@/pages/SoloPage'
import { usePrefs } from '@/store/prefs'

export function App() {
  const theme = usePrefs((s) => s.theme)
  return (
    <TooltipProvider delayDuration={500}>
      <BrowserRouter>
        <NavigationRequests />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/r/:code" element={<JoinLinkPage />} />
          <Route path="/room/:code" element={<RoomPage />} />
          <Route path="/solo" element={<SoloPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <InstallDialog />
      <Toaster theme={theme} position="bottom-right" offset={32} closeButton />
    </TooltipProvider>
  )
}
