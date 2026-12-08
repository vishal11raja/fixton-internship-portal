const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])
const shortHosts = new Set(['youtu.be', 'www.youtu.be'])
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com'])

function parseUrl(value) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port ? url : null
  } catch {
    return null
  }
}

export function isYouTubeUrl(value) {
  const host = parseUrl(value)?.hostname
  return youtubeHosts.has(host) || shortHosts.has(host) || embedHosts.has(host)
}

export function getYouTubeVideoId(value) {
  const url = parseUrl(value)
  if (!url) return null
  let id
  if (shortHosts.has(url.hostname)) {
    id = url.pathname.match(/^\/([\w-]+)\/?$/)?.[1]
  } else if (youtubeHosts.has(url.hostname) && /^\/watch\/?$/.test(url.pathname)) {
    const ids = url.searchParams.getAll('v')
    if (ids.length === 1) [id] = ids
  } else if (youtubeHosts.has(url.hostname) || embedHosts.has(url.hostname)) {
    id = url.pathname.match(/^\/embed\/([\w-]+)\/?$/)?.[1]
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
}

export function youtubeWatchUrl(id) {
  return 'https://www.youtube.com/watch?v=' + id
}

let loadingApi

export function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (loadingApi) return loadingApi

  loadingApi = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true

    function cleanup() {
      window.clearTimeout(timeout)
      script.removeEventListener('error', failed)
      if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previous
    }

    function failed() {
      cleanup()
      script.remove()
      reject(new Error('Could not load the YouTube player. Check your connection or browser extensions, then retry.'))
    }

    function ready() {
      if (!window.YT?.Player) return failed()
      cleanup()
      resolve(window.YT)
      if (typeof previous === 'function') previous()
    }

    const timeout = window.setTimeout(failed, 15000)
    window.onYouTubeIframeAPIReady = ready
    script.addEventListener('error', failed)
    document.head.append(script)
  }).catch((error) => {
    loadingApi = undefined
    throw error
  })
  return loadingApi
}
