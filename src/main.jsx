import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

const SupabaseStatus = import.meta.env.DEV
  ? lazy(() => import('./components/SupabaseStatus.jsx'))
  : null

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    {SupabaseStatus && <Suspense fallback={null}><SupabaseStatus /></Suspense>}
  </StrictMode>,
)
