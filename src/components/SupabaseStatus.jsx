import { useEffect, useState } from 'react'
import { checkSupabaseConnection } from '../lib/supabase.js'

export default function SupabaseStatus() {
  const [message, setMessage] = useState('Supabase Auth: checking…')

  useEffect(() => {
    const controller = new AbortController()
    checkSupabaseConnection(controller.signal).then((result) => {
      if (!controller.signal.aborted) setMessage(
        result.status === 'reachable' ? result.message : 'Supabase Auth: ' + result.message
      )
    }).catch(() => {
      if (!controller.signal.aborted) setMessage('Supabase Auth: check failed.')
    })
    return () => controller.abort()
  }, [])

  return <div className="preview" role="status" style={{
    position: 'fixed', bottom: 12, right: 12, zIndex: 5,
    maxWidth: 'calc(100vw - 24px)', whiteSpace: 'normal', pointerEvents: 'none',
  }}>
    {message}
  </div>
}
