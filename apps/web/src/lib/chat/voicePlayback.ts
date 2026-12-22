let playing: HTMLAudioElement | null = null

/** One voice message plays at a time: `el` is starting, so the one before it stops. */
export function startedPlaying(el: HTMLAudioElement): void {
  if (playing !== el) playing?.pause()
  playing = el
}

/** Before recording, so the microphone doesn't pick up what is playing. */
export function pausePlayback(): void {
  playing?.pause()
}
