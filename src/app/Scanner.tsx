import { cancel, checkPermissions, Format, openAppSettings, requestPermissions, scan } from "@tauri-apps/plugin-barcode-scanner"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Button } from "@/components/ui/button"

/**
 * Reads a QR code with the phone's camera. The camera shows behind the webview, so everything
 * but `view` is hidden while it looks.
 */
export function useScanner() {
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const looking = useRef(false)
  const cancelled = useRef(false)

  const stop = () => {
    if (!looking.current) return
    cancelled.current = true
    void cancel()
  }
  useEffect(() => stop, [])
  useEffect(() => {
    if (!scanning) return
    document.documentElement.classList.add("scanning")
    return () => document.documentElement.classList.remove("scanning")
  }, [scanning])

  /** What the code says, or nothing when there was none to read. */
  const read = async (): Promise<string | null> => {
    if (looking.current) return null
    setError(null)
    cancelled.current = false
    looking.current = true
    try {
      let permission = await checkPermissions()
      if (permission !== "granted") permission = await requestPermissions()
      if (permission !== "granted") {
        setError("Terminal may not use the camera. Allow it in Android’s settings, or paste the code.")
        await openAppSettings()
        return null
      }
      setScanning(true)
      const found = await scan({ windowed: true, formats: [Format.QRCode] })
      return cancelled.current ? null : found.content
    } catch (problem) {
      if (!cancelled.current) setError(`The camera couldn’t read a code: ${String(problem)}`)
      return null
    } finally {
      looking.current = false
      setScanning(false)
    }
  }

  const view =
    scanning &&
    createPortal(
      <div id="scanner" className="fixed inset-0 z-50 flex flex-col items-center justify-between p-8">
        <p className="rounded-md bg-background px-3 py-2 text-ui">Point the camera at the QR code</p>
        <div aria-hidden className="size-64 rounded-xl border-4 border-white" />
        <Button onClick={stop}>Cancel</Button>
      </div>,
      document.body,
    )
  return { scan: read, view, error }
}
