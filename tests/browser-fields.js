// Synthetic composition regression checks. This does not replace real OS IME acceptance.
export async function runFieldsSmoke() {
  const [
    React,
    { createRoot },
    { flushSync },
    { NameField, NumberField, TitleField },
    { EditorEngine },
    { bankSample },
  ] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Fields.tsx'),
    import('/src/core/editor.ts'),
    import('/src/core/samples.ts'),
  ])
  const host = document.createElement('div')
  Object.assign(host.style, { position: 'fixed', left: '-12000px', width: '400px' })
  document.body.append(host)
  const engine = new EditorEngine(bankSample()),
    passed = []
  const assert = (v, message) => {
    if (!v) throw Error(message)
    passed.push(message)
  }
  function Harness() {
    const { document: doc } = React.useSyncExternalStore(engine.subscribe, engine.getSnapshot)
    const node = doc.nodes.find((n) => n.id === 'login')
    return React.createElement(
      'div',
      null,
      React.createElement(NameField, {
        engine,
        value: node.label,
        label: '名称',
        apply: (label) => engine.updateNode(node.id, { label }),
      }),
      React.createElement(NumberField, {
        engine,
        label: '宽度',
        value: node.width,
        min: 48,
        max: 12000,
        onChange: (width) => engine.updateNode(node.id, { width }),
      }),
      React.createElement(TitleField, {
        engine,
        label: '标题',
        value: doc.title,
        apply: (title) => engine.commit('改标题', (d) => (d.title = title)),
      }),
    )
  }
  const root = createRoot(host)
  flushSync(() => root.render(React.createElement(Harness)))
  const name = host.querySelector('textarea'),
    number = host.querySelector('input[type=number]'),
    title = host.querySelector('input:not([type])')
  const nativeValue = (el, value) =>
    Object.getOwnPropertyDescriptor(
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
      'value',
    ).set.call(el, value)
  const change = (el, value) => {
    nativeValue(el, value)
    flushSync(() =>
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value })),
    )
  }
  const key = (el, k, extra = {}) =>
    flushSync(() =>
      el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra })),
    )
  const composition = (el, type, data = '') =>
    flushSync(() => el.dispatchEvent(new CompositionEvent(type, { bubbles: true, data })))
  const settle = () => new Promise((r) => setTimeout(r, 0))
  try {
    name.focus()
    composition(name, 'compositionstart')
    change(name, '校园')
    const revision = engine.getSnapshot().document.revision
    let rejected = false
    try {
      engine.setSelection(['password'])
    } catch {
      rejected = true
    }
    assert(
      rejected && engine.getSnapshot().document.revision === revision && engine.hasDraft,
      'composition blocks external selection and cannot commit partial Chinese text',
    )
    key(name, 'Enter', { isComposing: true, keyCode: 229 })
    key(name, 'Escape', { isComposing: true, keyCode: 229 })
    assert(
      engine.getSnapshot().document.revision === revision && engine.hasDraft,
      'composition Enter and Escape do not submit or cancel the diagram draft',
    )
    flushSync(() => name.blur())
    nativeValue(name, '校园二手交易')
    composition(name, 'compositionend', '校园二手交易')
    await settle()
    assert(
      engine.getSnapshot().document.nodes.find((n) => n.id === 'login').label === '校园二手交易' &&
        !engine.hasDraft,
      'blur during composition commits the final DOM text instead of its earlier partial value',
    )
    const once = engine.getSnapshot().document.revision
    change(name, '校园二手交易')
    flushSync(() => name.blur())
    await settle()
    assert(
      engine.getSnapshot().document.revision === once,
      'the final input event after composition cannot create duplicate history',
    )
    number.focus()
    change(number, '1')
    key(number, 'Enter')
    assert(
      engine.hasDraft && number.getAttribute('aria-invalid') === 'true',
      'invalid numeric draft remains available with an inline error',
    )
    name.focus()
    change(name, '不能覆盖错误草稿')
    assert(engine.hasDraft && name.value === '校园二手交易', 'another field cannot replace an invalid draft')
    number.focus()
    key(number, 'Escape')
    await settle()
    assert(!engine.hasDraft && number.value === '142', 'Escape restores the original numeric value')
    name.focus()
    change(name, '两行\n名称')
    key(name, 'Enter', { shiftKey: true })
    assert(engine.hasDraft, 'Shift Enter leaves multiline text uncommitted')
    key(name, 'Escape')
    await settle()
    assert(
      !engine.hasDraft && name.value === '校园二手交易',
      'Escape cancels a multiline name without modifying the document',
    )
    title.focus()
    composition(title, 'compositionstart')
    change(title, '毕业设计')
    let titleBlocked = false
    try {
      engine.flushEdit()
    } catch {
      titleBlocked = true
    }
    assert(titleBlocked, 'project titles use the same composition protection')
    composition(title, 'compositionend', '毕业设计')
    key(title, 'Enter')
    await settle()
    assert(
      engine.getSnapshot().document.title === '毕业设计',
      'project title submits normally after composition ends',
    )
    return { passed, ime: 'synthetic events only' }
  } finally {
    engine.cancelEdit()
    root.unmount()
    host.remove()
  }
}
