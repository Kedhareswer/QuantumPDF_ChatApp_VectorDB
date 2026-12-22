interface InstallEvent extends Event {
  prompt: () => Promise<void>
}

let event: InstallEvent | null = null
const listeners = new Set<() => void>()
const set = (next: InstallEvent | null) => {
  event = next
  listeners.forEach((listener) => listener())
}

/** The browser offers installation once, early. Keep it for the menu instead of showing a banner. */
export function listenForInstall(): () => void {
  const offered = (e: Event) => {
    e.preventDefault()
    set(e as InstallEvent)
  }
  const installed = () => set(null)
  window.addEventListener("beforeinstallprompt", offered)
  window.addEventListener("appinstalled", installed)
  return () => {
    window.removeEventListener("beforeinstallprompt", offered)
    window.removeEventListener("appinstalled", installed)
  }
}

export const installPrompt = {
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  isAvailable: () => event !== null,
  show: async () => {
    const current = event
    set(null)
    await current?.prompt()
  },
}
