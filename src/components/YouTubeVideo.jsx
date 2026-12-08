import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { loadYouTubeApi, youtubeWatchUrl } from '../lib/youtube.js'

const playerErrors = {
  2: 'YouTube rejected this video ID.',
  5: 'YouTube could not play this video in your browser.',
  100: 'This YouTube video is private, removed, or unavailable.',
  101: 'The video owner has disabled playback on other websites.',
  150: 'The video owner has disabled playback on other websites.',
  153: 'YouTube could not identify the embedding site. Check the site or browser referrer settings.',
}

export default function YouTubeVideo({ videoId, title, onEnded }) {
  const container = useRef(null)
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState({ loading: true })
  const ended = useEffectEvent(() => onEnded?.())

  useEffect(() => {
    const host = container.current
    let active = true
    let player
    let playerTimeout
    let ready = false

    loadYouTubeApi().then((api) => {
      if (!active) return
      const iframe = document.createElement('iframe')
      const url = new URL('https://www.youtube.com/embed/' + videoId)
      url.search = new URLSearchParams({ enablejsapi: '1', origin: window.location.origin, playsinline: '1' }).toString()
      iframe.src = url.href
      iframe.title = title
      iframe.allowFullscreen = true
      iframe.allow = 'encrypted-media; picture-in-picture; fullscreen'
      iframe.referrerPolicy = 'strict-origin-when-cross-origin'
      host.append(iframe)

      playerTimeout = window.setTimeout(() => {
        if (active) setStatus({ error: 'The YouTube player did not respond. Check your connection and retry.' })
      }, 15000)
      player = new api.Player(iframe, {
        events: {
          onReady() {
            window.clearTimeout(playerTimeout)
            ready = true
            if (active) setStatus((current) => current.error ? current : { loading: false })
          },
          onStateChange(event) {
            if (active && ready && event.data === api.PlayerState.ENDED) ended()
          },
          onError(event) {
            window.clearTimeout(playerTimeout)
            ready = false
            if (active) setStatus({ error: playerErrors[event.data] ?? 'This YouTube video could not be played.' })
          },
        },
      })
    }).catch((error) => {
      window.clearTimeout(playerTimeout)
      if (active) setStatus({ error: error.message || 'Could not open the YouTube player.' })
    })

    return () => {
      active = false
      window.clearTimeout(playerTimeout)
      player?.destroy()
      host.replaceChildren()
    }
  }, [videoId, title, attempt])

  return <div className="stack">
    <div className="youtube-player" ref={container} />
    {status.loading && <p role="status">Loading YouTube player…</p>}
    {status.error && <div className="stack">
      <p role="alert">{status.error}</p>
      <div className="actions">
        <button className="button secondary" type="button" onClick={() => {
          setStatus({ loading: true })
          setAttempt((value) => value + 1)
        }}>Retry YouTube player</button>
        <a className="button secondary" href={youtubeWatchUrl(videoId)} target="_blank" rel="noreferrer">Open on YouTube</a>
      </div>
      <p>Playback outside the portal doesn’t report lesson completion.</p>
    </div>}
  </div>
}
