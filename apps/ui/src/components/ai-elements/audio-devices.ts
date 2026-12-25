import { useCallback, useEffect, useState } from "react"

export const useAudioDevices = () => {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [hasPermission, setHasPermission] = useState(false)

  const load = useCallback(async (ask: boolean) => {
    try {
      setLoading(true)
      setError(null)
      // Browsers leave it out on plain http, except on localhost.
      const media = navigator.mediaDevices as MediaDevices | undefined
      if (!media) {
        throw new Error("The microphone needs an https address or localhost.")
      }
      if (ask) {
        const stream = await media.getUserMedia({ audio: true })
        for (const track of stream.getTracks()) track.stop()
        setHasPermission(true)
      }
      const deviceList = await media.enumerateDevices()
      setDevices(deviceList.filter((device) => device.kind === "audioinput"))
    } catch (caughtError) {
      const message =
        caughtError instanceof Error
          ? caughtError.message
          : "Failed to get audio devices"
      setError(message)
      console.error("Error getting audio devices:", message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    queueMicrotask(() => void load(false))
    const media = navigator.mediaDevices as MediaDevices | undefined
    const handleDeviceChange = () => void load(false)
    media?.addEventListener("devicechange", handleDeviceChange)
    return () => media?.removeEventListener("devicechange", handleDeviceChange)
  }, [load])

  const loadDevices = useCallback(() => load(true), [load])

  return { devices, error, hasPermission, loadDevices, loading }
}
