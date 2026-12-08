import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { webUrl } from '../data/portal.js'
import { getYouTubeVideoId } from '../lib/youtube.js'
import YouTubeVideo from './YouTubeVideo.jsx'

export default function CourseVideo({ lesson, onEnded }) {
  const id = getYouTubeVideoId(lesson.video_url)
  if (id) return <YouTubeVideo key={id} videoId={id} title={lesson.title} onEnded={onEnded} />
  return <NativeVideo key={lesson.video_storage_path ?? lesson.video_url} lesson={lesson} onEnded={onEnded} />
}

function NativeVideo({ lesson, onEnded }) {
  const path = lesson.video_storage_path
  const resumeAt = useRef(0)
  const [result, setResult] = useState(null)
  const [version, setVersion] = useState(0)
  const [playbackError, setPlaybackError] = useState(false)

  useEffect(() => {
    if (!path) return
    let cancelled = false
    supabase.storage.from('fixton-course-videos').createSignedUrl(path, 900).then(({ data, error }) => {
      if (!cancelled) setResult({ path, version, url: error ? '' : data?.signedUrl })
    }).catch(() => {
      if (!cancelled) setResult({ path, version, url: '' })
    })
    return () => { cancelled = true }
  }, [path, version])

  const current = result?.path === path && result?.version === version ? result : null
  const source = path ? current?.url : webUrl(lesson.video_url)
  if (path && !current) return <p role="status">Opening private video…</p>

  return <>{source && <video controls src={source} aria-label={lesson.title} onEnded={onEnded} onLoadedMetadata={(event) => { if (resumeAt.current) event.currentTarget.currentTime = resumeAt.current }}
      onError={(event) => { resumeAt.current = event.currentTarget.currentTime; setPlaybackError(true) }} />}
    {(!source || playbackError) && <div className="stack"><p role="alert">Video unavailable. Check access or the video format.</p>
      {path && <button className="button secondary" type="button" onClick={() => { setPlaybackError(false); setVersion(version + 1) }}>Refresh video link</button>}
    </div>}
  </>
}


