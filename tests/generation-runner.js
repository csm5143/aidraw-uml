const output = document.querySelector('#result')
const only = new URLSearchParams(location.search).get('suite')
try {
  const suites = {}
  for (const [name, path, entry] of [
    ['baseline', './browser-smoke.js', 'runCanvasSmoke'],
    ['v02', './browser-v02.js', 'runV02Smoke'],
    ['fields', './browser-fields.js', 'runFieldsSmoke'],
    ['rc2', './browser-rc2.js', 'runRc2Smoke'],
    ['generation', './browser-generation.js', 'runGenerationSmoke'],
    ['workbench', './browser-workbench.js', 'runWorkbenchSmoke'],
  ]) {
    if (only && name !== only) continue
    output.textContent = `正在执行 ${name}…`
    suites[name] = await (await import(/* @vite-ignore */ path))[entry]()
  }
  if (!Object.keys(suites).length) throw Error('找不到回归套件：' + only)
  output.textContent = JSON.stringify(
    { status: 'passed', total: Object.values(suites).reduce((sum, s) => sum + s.passed.length, 0), suites },
    null,
    2,
  )
} catch (e) {
  output.textContent = JSON.stringify({ status: 'failed', error: e.message, stack: e.stack }, null, 2)
}
