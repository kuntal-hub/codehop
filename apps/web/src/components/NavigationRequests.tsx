import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { useUi } from '@/store/ui'

/** Goes to pages asked for outside React (see `requestNavigation`). Renders nothing. */
export function NavigationRequests() {
  const to = useUi((s) => s.navigateTo)
  const navigate = useNavigate()
  useEffect(() => {
    if (to === null) return
    useUi.setState({ navigateTo: null })
    void navigate(to)
  }, [to, navigate])
  return null
}
