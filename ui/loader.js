// Minimal stand-in for the DSH client module loader: the Launchpad client
// script registers its factory here; boot.js then instantiates it.
window.__lpErrors = []
window.addEventListener('error', (event) => {
  window.__lpErrors.push(String((event && event.message) || 'error'))
})
window.addEventListener('unhandledrejection', (event) => {
  window.__lpErrors.push(String((event && event.reason) || 'unhandledrejection'))
})

window.__ModuleLoader__ = {
  defs: [],
  load(definition) {
    this.defs.push(definition)
  },
}
