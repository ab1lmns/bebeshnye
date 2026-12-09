import { useEffect, useRef, useState } from 'react'
import { countdown, type Room } from './race'

type Cue = 'countdown' | 'start' | 'hooves' | 'finish'
type Mixer = { context: AudioContext; volume: GainNode; clips: Map<Cue, AudioBuffer> }

const files = import.meta.glob<string>('./audio/*.mp3', { eager: true, query: '?url', import: 'default' })
const cues: Cue[] = ['countdown', 'start', 'hooves', 'finish']

function tone(mixer: Mixer, frequency: number, at: number, duration: number, volume: number, type: OscillatorType = 'sine', fall = 1) {
  const { context } = mixer
  const sound = context.createOscillator()
  const envelope = context.createGain()
  sound.type = type
  sound.frequency.setValueAtTime(frequency, at)
  sound.frequency.exponentialRampToValueAtTime(frequency * fall, at + duration)
  envelope.gain.setValueAtTime(.0001, at)
  envelope.gain.exponentialRampToValueAtTime(volume, at + .012)
  envelope.gain.exponentialRampToValueAtTime(.0001, at + duration)
  sound.connect(envelope).connect(mixer.volume)
  sound.start(at)
  sound.stop(at + duration)
}

function play(mixer: Mixer, cue: Cue, beat = 3) {
  if (mixer.context.state !== 'running') return
  const sample = mixer.clips.get(cue)
  if (sample) {
    const source = mixer.context.createBufferSource()
    source.buffer = sample
    source.connect(mixer.volume)
    source.start()
    return
  }

  const at = mixer.context.currentTime + .02
  if (cue === 'countdown') {
    const pitch = 548 + (3 - beat) * 92
    tone(mixer, pitch, at, .29, .24, 'triangle')
    tone(mixer, pitch * 2.03, at + .015, .32, .077)
  } else if (cue === 'start') {
    [523.25, 659.25, 783.99, 1046.5].forEach((pitch, index) => {
      tone(mixer, pitch, at + index * .075, .44, .22, 'triangle')
      tone(mixer, pitch * 2, at + index * .075 + .008, .29, .065)
    })
  } else if (cue === 'hooves') {
    tone(mixer, 150, at, .085, .17, 'triangle', .52)
    tone(mixer, 105, at + .12, .09, .14, 'triangle', .48)
    tone(mixer, 1560, at + .13, .17, .029, 'sine', .88)
  } else {
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((pitch, index) => {
      tone(mixer, pitch, at + index * .105, .75, .16, 'triangle')
      tone(mixer, pitch * 2.07, at + index * .105, .5, .048)
    })
    tone(mixer, 261.63, at + .3, .77, .12, 'triangle')
  }
}

export function useRaceSound(room: Room | null, now: number) {
  const [enabled, setEnabled] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const mixer = useRef<Mixer | null>(null)
  const previous = useRef({ round: '', signal: '', phase: '', distance: 0, hoofAt: 0 })
  const signal = room ? countdown(room, now) : ''
  const round = room?.round_id ?? ''
  const phase = room?.phase ?? ''
  const distance = room ? room.blue_progress + room.red_progress : 0

  useEffect(() => () => {
    if (mixer.current) void mixer.current.context.close().catch(() => {})
    mixer.current = null
  }, [])

  useEffect(() => {
    const last = previous.current
    const current = { round, signal, phase, distance, hoofAt: last.round === round ? last.hoofAt : 0 }
    previous.current = current
    const output = mixer.current
    if (!enabled || !output || last.round !== round) return
    if (phase === 'finished' && last.phase !== 'finished') play(output, 'finish')
    if (signal && signal !== last.signal) {
      if (signal === 'БЕ-Е-Е!') play(output, 'start')
      else if (Number(signal) <= 3) play(output, 'countdown', Number(signal))
    }
    if (phase === 'racing' && distance > last.distance && now - current.hoofAt >= 360) {
      current.hoofAt = now
      play(output, 'hooves')
    }
  }, [enabled, round, signal, phase, distance, now])

  async function toggle() {
    if (enabled && mixer.current) {
      mixer.current.volume.gain.value = 0
      setEnabled(false)
      return
    }
    try {
      if (!mixer.current) {
        const WebAudio = window.AudioContext ??
          (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!WebAudio) throw new Error('Audio unavailable')
        const context = new WebAudio()
        const volume = context.createGain()
        volume.gain.value = .38
        volume.connect(context.destination)
        const output: Mixer = { context, volume, clips: new Map() }
        mixer.current = output
        for (const cue of cues) {
          const url = files['./audio/' + cue + '.mp3']
          if (!url) continue
          void fetch(url).then(response => response.arrayBuffer())
            .then(data => context.decodeAudioData(data))
            .then(sample => output.clips.set(cue, sample)).catch(() => {})
        }
      }
      const { context, volume } = mixer.current
      await context.resume()
      volume.gain.value = .38
      setUnavailable(false)
      setEnabled(true)
      play(mixer.current, 'countdown')
    } catch {
      setUnavailable(true)
    }
  }

  return { enabled, unavailable, toggle }
}
