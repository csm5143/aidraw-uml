// Run only in a disposable browser profile. It injects storage faults and restores the initial records.
export async function runStorageSmoke() {
  const storage = await import('/src/persistence/storage.ts'),
    { acquireWriter } = await import('/src/persistence/autosave.ts'),
    { bankSample, campusSample } = await import('/src/core/samples.ts')
  const repo = new storage.DocumentRepository(),
    original = await repo.read(),
    passed = []
  const assert = (v, name) => {
    if (!v) throw new Error(name)
    passed.push(name)
  }
  try {
    const extra = await acquireWriter()
    assert(!extra.writable, 'second writer is denied while the application owns the lease')
    extra.release()
    const a = bankSample(),
      b = campusSample()
    await storage.indexedStore.write({
      current: storage.savedRecord(a),
      recovery: storage.savedRecord(b),
      beforeRestore: undefined,
      quarantine: undefined,
    })
    const before = await repo.read()
    let rejected = false
    try {
      await storage.indexedStore.write({ current: storage.savedRecord(b), recovery: () => {} })
    } catch {
      rejected = true
    }
    assert(
      rejected && JSON.stringify(await repo.read()) === JSON.stringify(before),
      'real IndexedDB abort rolls back an earlier put when a later put fails',
    )
    await storage.indexedStore.write({ current: { schemaVersion: 999 } })
    const protectedStartup = await repo.inspect()
    assert(
      protectedStartup.status === 'protected' && !protectedStartup.document,
      'future current never becomes an editable sample on startup inspection',
    )
    assert(
      storage.validRecord((await repo.read()).recovery)?.title === b.title,
      'good recovery survives damaged current',
    )
    await repo.replace(b)
    const restored = await repo.read()
    assert(
      storage.recordDocument(restored.current).title === b.title && restored.quarantine.schemaVersion === 999,
      'explicit restore atomically preserves raw invalid current in quarantine',
    )
    const raw = await (await fetch('/tests/fixtures/bank-v1.json')).json()
    await storage.indexedStore.write({ current: raw, beforeRestore: undefined })
    await repo.save(storage.recordDocument(raw))
    const migrated = await repo.read()
    assert(
      JSON.stringify(migrated.beforeRestore) === JSON.stringify(raw) &&
        storage.recordDocument(migrated.current).schemaVersion === 2,
      'real IndexedDB migration preserves exact v1 original',
    )
    return { passed }
  } finally {
    await storage.indexedStore.write(original)
  }
}
