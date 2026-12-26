import { type ComponentType, useEffect, useState } from "react"
import { useControl } from "./context"

/**
 * A view that stays out of the launch. Not React.lazy: that holds back what it
 * reveals for 300 ms, even once the code is there.
 */
export function loadable<P extends object>(name: string, load: () => Promise<{ default: ComponentType<P> }>) {
  let ready: ComponentType<P> | undefined
  const preload = async () => {
    ready ??= (await load()).default
    return ready
  }
  function View(props: P) {
    const control = useControl()
    const [Loaded, setLoaded] = useState(() => ready)
    useEffect(() => {
      if (Loaded) return
      preload().then(
        (loaded) => setLoaded(() => loaded),
        () => control.notify(`${name} couldn’t be loaded. Restart the app and try again.`, "error"),
      )
    }, [Loaded, control])
    return Loaded ? <Loaded {...props} /> : null
  }
  return { View, preload }
}
