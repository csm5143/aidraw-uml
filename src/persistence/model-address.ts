export function modelBaseUrl(value: string): string {
  try {
    const url = new URL(value.trim())
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      return ''
    url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') || '/'
    return url.href.replace(/\/$/, '')
  } catch {
    return ''
  }
}
