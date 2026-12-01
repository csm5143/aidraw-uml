import { createRoot } from 'react-dom/client'
import { Workspace } from './ui/Workspace'
import { WorkspaceSession } from './workspace/session'
import { acquireWriter } from './persistence/autosave'
import { libraryStore, LibraryRepository, MemoryLibraryStore } from './persistence/library'
import { downloadRaw } from './persistence/storage'
import { createAiHistoryStore } from './persistence/ai-history'
import './ui/styles.css'

async function start() {
  const lease = await acquireWriter()
  const root = createRoot(document.getElementById('root')!)
  let timer: ReturnType<typeof setTimeout> | undefined
  let repository: LibraryRepository | undefined,
    workspace: WorkspaceSession | undefined,
    stopped = false
  try {
    await Promise.race([
      (async () => {
        const store = lease.writable ? libraryStore : new MemoryLibraryStore(await libraryStore.read())
        if (stopped) throw Error('读取已取消')
        repository = new LibraryRepository(store)
        workspace = new WorkspaceSession(repository, lease.writable)
        await workspace.start(true)
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('本机图纸库读取超时。原记录已保留，请重新读取。')), 8000)
      }),
    ])
    window.addEventListener(
      'pagehide',
      () => {
        void workspace!.dispose().finally(lease.release)
      },
      { once: true },
    )
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) location.reload()
    })
    root.render(<Workspace workspace={workspace!} lease={lease} aiHistory={createAiHistoryStore()} />)
  } catch (e) {
    stopped = true
    repository?.cancel()
    lease.release()
    root.render(
      <main className="workspace-recovery">
        <h1>本机图纸库暂时无法打开</h1>
        <p role="alert">{e instanceof Error ? e.message : '读取失败'}</p>
        <p>没有创建空白库覆盖原记录。可以下载可读取的原始记录后再处理。</p>
        <button className="button" onClick={() => location.reload()}>
          重新读取
        </button>
        <button
          className="button"
          onClick={async (event) => {
            const button = event.currentTarget
            try {
              downloadRaw(await libraryStore.read(), 'AIdraw本机原始记录.json')
            } catch {
              button.textContent = '读取失败，请保留浏览器数据'
            }
          }}
        >
          下载原始记录
        </button>
      </main>,
    )
  } finally {
    clearTimeout(timer)
  }
}
void start()
