/** The short tap a phone's own keys give. */
export const buzz = (milliseconds = 8) => navigator.vibrate?.(milliseconds)
