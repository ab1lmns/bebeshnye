import { useCallback, useEffect, useRef, useState } from 'react'

type Stage = 'idle' | 'requesting' | 'quiet' | 'voice' | 'ready' | 'recover' | 'error'
type AudioResources = { context: AudioContext; stream?: MediaStream; frame?: number }
const clamp = (value: number) => Math.min(1, Math.max(0, value))

export function percentile(samples: number[], fraction: number) {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) * fraction)] ?? 0
}

function micError(error: unknown) {
  const name = error instanceof Error ? error.name : ''
  if (!window.isSecureContext) return 'Откройте игру по HTTPS, чтобы включить микрофон.'
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Доступ к микрофону закрыт. Разрешите его в настройках сайта и попробуйте снова.'
  if (name === 'NotFoundError') return 'Микрофон не найден. Проверьте подключение устройства.'
  if (name === 'NotReadableError') return 'Микрофон недоступен. Закройте другие приложения, которые могут его использовать.'
  return 'Не удалось включить микрофон. Откройте игру в Safari или Chrome и попробуйте снова.'
}

export function useMicrophone() {
  const [stage, setStage] = useState<Stage>('idle')
  const [level, setLevel] = useState(0)
  const [message, setMessage] = useState('')
  const resources = useRef<AudioResources | null>(null)
  const smoothed = useRef(0)
  const windowLevels = useRef<number[]>([])

  const release = useCallback(() => {
    const current = resources.current
    resources.current = null
    if (!current) return
    if (current.frame !== undefined) cancelAnimationFrame(current.frame)
    current.stream?.getTracks().forEach(track => track.stop())
    if (current.context.state !== 'closed') void current.context.close().catch(() => {})
    smoothed.current = 0
    windowLevels.current = []
  }, [])

  const stop = useCallback(() => {
    release()
    setLevel(0)
    setStage('idle')
    setMessage('')
  }, [release])

  useEffect(() => {
    const recover = () => {
      if (document.hidden && resources.current) {
        release()
        setLevel(0)
        setStage('recover')
        setMessage('Вы вернулись в игру. Нажмите, чтобы снова включить микрофон.')
      }
    }
    document.addEventListener('visibilitychange', recover)
    window.addEventListener('pagehide', stop)
    return () => {
      release()
      document.removeEventListener('visibilitychange', recover)
      window.removeEventListener('pagehide', stop)
    }
  }, [release, stop])

  async function start() {
    release()
    setMessage('')
    setLevel(0)
    setStage('requesting')
    let current: AudioResources | undefined

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error()
      const WebAudio = window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!WebAudio) throw new Error()
      const context = new WebAudio()
      current = { context }
      resources.current = current
      void context.resume().catch(() => {})
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: false },
          video: false,
        })
      } catch (failure) {
        if (!(failure instanceof Error) || !['OverconstrainedError', 'TypeError'].includes(failure.name) ||
          resources.current !== current) throw failure
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      }
      if (resources.current !== current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }

      current.stream = stream
      const active = current
      const interrupted = () => {
        if (resources.current !== active) return
        release()
        setLevel(0)
        setStage('recover')
        setMessage('Микрофон прервался. Включите его снова, чтобы продолжить.')
      }
      const track = stream.getAudioTracks()[0]
      track?.addEventListener('ended', interrupted)
      track?.addEventListener('mute', interrupted)
      const analyser = context.createAnalyser()
      analyser.fftSize = 1024
      const mute = context.createGain()
      mute.gain.value = 0
      context.createMediaStreamSource(stream).connect(analyser).connect(mute).connect(context.destination)
      if (context.state !== 'running') {
        void context.resume().catch(() => {})
        await new Promise(resolve => window.setTimeout(resolve, 180))
        if (resources.current !== current) return
        if ((context.state as AudioContextState) !== 'running') { interrupted(); return }
      }
      context.addEventListener('statechange', () => {
        if (context.state !== 'running') interrupted()
      })
      const samples = new Float32Array(analyser.fftSize)
      const quiet: number[] = []
      const voice: number[] = []
      let stageLocal: Stage = 'quiet'
      let began = performance.now()
      let previous = began
      let meterAt = 0
      let floor = 0.004
      let upper = 0.06
      setStage('quiet')

      const draw = (now: number) => {
        if (resources.current !== active) return
        analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (const sample of samples) sum += sample * sample
        const rms = Math.sqrt(sum / samples.length)
        if (stageLocal === 'quiet') {
          quiet.push(rms)
          if (now - began >= 1300) {
            floor = Math.max(0.004, percentile(quiet, 0.82) * 1.25)
            began = now
            stageLocal = 'voice'
            setStage('voice')
          }
        } else if (stageLocal === 'voice') {
          if (now - began > 250) voice.push(rms)
          if (now - began >= 2000) {
            const response = percentile(voice, 0.86)
            if (response < floor + Math.max(0.003, floor * 0.22)) {
              release()
              setLevel(0)
              setStage('error')
              setMessage('Голос слабо отличается от шума. Поднесите телефон ближе и повторите проверку.')
              return
            }
            upper = Math.max(response, floor + 0.009)
            stageLocal = 'ready'
            setStage('ready')
          }
        }

        const raw = clamp((rms - floor) / (upper - floor))
        const timeConstant = raw > smoothed.current ? 110 : 155
        smoothed.current += (raw - smoothed.current) * (1 - Math.exp(-Math.min(now - previous, 50) / timeConstant))
        previous = now
        if (stageLocal === 'ready') windowLevels.current.push(smoothed.current)
        if (windowLevels.current.length > 32) windowLevels.current.shift()
        if (now - meterAt >= 50) {
          setLevel(smoothed.current)
          meterAt = now
        }
        active.frame = requestAnimationFrame(draw)
      }
      active.frame = requestAnimationFrame(draw)
    } catch (failure) {
      if (current && resources.current !== current) return
      release()
      setStage('error')
      setMessage(micError(failure))
    }
  }

  const readLevel = useCallback(() => {
    const values = windowLevels.current.splice(0)
    if (document.hidden || !resources.current || values.length === 0) return 0
    return Math.round(values.reduce((sum, value) => sum + value, 0) * 1000 / values.length) / 1000
  }, [])

  return { stage, level, message, start, stop, readLevel }
}
