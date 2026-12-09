import { useEffect, useState } from 'react'
import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const supabase = url && /^https?:\/\//.test(url) && key ? createClient(url, key, {
  auth: { storageKey: location.pathname.startsWith('/join/') ? 'bebeshnye-player' : 'bebeshnye-host' },
}) : null

export const colors = ['blue', 'red'] as const
export type Color = typeof colors[number]
export type Phase = 'lobby' | 'countdown' | 'racing' | 'finished'
export type Room = {
  code: string
  phase: Phase
  round_id: string
  starts_at: string | null
  ends_at: string | null
  finished_at: string | null
  winner: Color | 'tie' | null
  blue_name: string | null
  red_name: string | null
  blue_progress: number
  red_progress: number
  race_seconds?: number
  countdown_seconds?: number
  revision: number
}

export type Presence = Partial<Record<Color, { ready: boolean; seen: string | null }>>
type Snapshot = { room: Room; seat: Color | null; server_now: string; presence: Presence | null }

export const raceTiming = {
  race: { min: 5, max: 60, initial: 12 },
  countdown: { min: 3, max: 10, initial: 3 },
}

const messages: Record<string, string> = {
  room_not_found: 'Комната не найдена. Проверьте код или отсканируйте QR ещё раз.',
  room_full: 'Места заняты',
  invalid_name: 'Введите имя длиной от 1 до 24 символов.',
  lobby_required: 'Сейчас идёт заезд. Дождитесь новой пары.',
  seat_required: 'Место освобождено. Войдите в комнату снова.',
  players_not_ready: 'Оба игрока должны пройти проверку микрофона и оставаться на связи.',
  host_required: 'У этого аккаунта нет доступа ведущего. Проверьте список ведущих в Supabase.',
  verified_host_email_required: 'Для создания комнаты войдите под аккаунтом с подтверждённой почтой.',
  round_changed: 'Раунд уже сменился. Попробуйте ещё раз.',
  action_unavailable: 'Действие недоступно на этом этапе гонки.',
  lobby_settings_only: 'Настройки можно менять в лобби перед стартом.',
  invalid_race_settings: 'Укажите целое число секунд в допустимом диапазоне.',
  invalid_credentials: 'Проверьте почту и пароль.',
  email_not_confirmed: 'Сначала откройте письмо и подтвердите почту.',
  email_address_invalid: 'Проверьте адрес электронной почты.',
  email_address_not_authorized: 'Не удалось отправить письмо на этот адрес. Обратитесь к организатору.',
  email_exists: 'Если у вас уже есть аккаунт, откройте вкладку «Вход».',
  user_already_exists: 'Если у вас уже есть аккаунт, откройте вкладку «Вход».',
  signup_disabled: 'Регистрация пока выключена. Обратитесь к организатору.',
  weak_password: 'Выберите более надёжный пароль и попробуйте ещё раз.',
  over_email_send_rate_limit: 'Письмо уже запрошено. Подождите и попробуйте ещё раз.',
  anonymous_provider_disabled: 'Анонимный вход пока выключен в настройках Supabase.',
  over_request_rate_limit: 'Слишком много попыток. Подождите немного и попробуйте снова.',
}

export function errorText(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error) {
    const code = 'code' in error ? String(error.code) : ''
    return messages[code] ?? messages[String(error.message)] ?? 'Не удалось связаться с сервером. Проверьте подключение и настройки Supabase.'
  }
  return 'Не удалось выполнить действие. Попробуйте ещё раз.'
}

export async function rpc<T = void>(name: string, args: Record<string, unknown>) {
  if (!supabase) throw new Error('Supabase unavailable')
  const { data, error } = await supabase.rpc(name, args).abortSignal(AbortSignal.timeout(4500))
  if (error) throw error
  return data as T
}

export function useClock(offset = 0) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 80)
    return () => window.clearInterval(timer)
  }, [])
  return now + offset
}

export function useRoom(code: string, identity = '', host = false) {
  const [room, setRoom] = useState<Room | null>(null)
  const [presence, setPresence] = useState<Presence>({})
  const [seat, setSeat] = useState<Color | null>(null)
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState('')
  const [live, setLive] = useState(false)
  const [reloads, setReloads] = useState(0)

  useEffect(() => {
    if (!supabase || !code) return
    const client = supabase
    let active = true
    let latest: Room | null = null
    let busy = false
    let queued = false
    let bestLatency = Infinity
    let socketReady = false

    async function refresh() {
      if (busy) { queued = true; return }
      busy = true
      const began = Date.now()
      try {
        const data = await rpc<Snapshot>('race_state', { p_code: code })
        if (!active) return
        const latency = Date.now() - began
        if (latency <= bestLatency + 25) {
          bestLatency = Math.min(latency, bestLatency)
          setOffset(Date.parse(data.server_now) - (began + latency / 2))
        }
        if (!latest || data.room.revision >= latest.revision) {
          latest = data.room
          setRoom(data.room)
          setSeat(data.seat)
          setPresence(data.presence ?? {})
        }
        setError('')
      } catch (failure) {
        if (active) setError(errorText(failure))
      } finally {
        busy = false
        if (active && queued) { queued = false; void refresh() }
      }
    }

    const channel = client.channel('race-' + code + '-' + crypto.getRandomValues(new Uint32Array(1))[0])
    channel.on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'race_display', filter: 'code=eq.' + code,
    }, payload => {
      const update = payload.new as Room
      if (!active || (latest && update.revision < latest.revision)) return
      const membershipChanged = !latest || latest.round_id !== update.round_id ||
        latest.blue_name !== update.blue_name || latest.red_name !== update.red_name
      latest = update
      setRoom(update)
      setError('')
      if (identity && membershipChanged) void refresh()
    }).subscribe(status => {
      if (!active) return
      socketReady = status === 'SUBSCRIBED'
      setLive(socketReady)
      if (socketReady) { bestLatency = Infinity; void refresh() }
    })

    const resync = () => { if (!document.hidden) { bestLatency = Infinity; void refresh() } }
    void refresh()
    let cycle = 0
    const timer = window.setInterval(() => {
      cycle += 1
      const racing = latest?.phase === 'racing' || latest?.phase === 'countdown'
      const interval = host ? (racing ? 1 : 2) : (racing ? 3 : 5)
      if (!document.hidden && ((!socketReady && racing) || cycle % interval === 0)) void refresh()
    }, 850)
    window.addEventListener('online', resync)
    document.addEventListener('visibilitychange', resync)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('online', resync)
      document.removeEventListener('visibilitychange', resync)
      void client.removeChannel(channel)
    }
  }, [code, identity, host, reloads])

  return { room: room?.code === code ? room : null, seat, presence, offset, error, live, refresh: () => setReloads(count => count + 1) }
}

export function online(presence: Presence, color: Color, now: number, phase: Phase) {
  const seen = presence[color]?.seen
  return Boolean(seen && now - Date.parse(seen) < (phase === 'racing' ? 1750 : 5000))
}

export function playerName(room: Room, color: Color) {
  return color === 'blue' ? room.blue_name : room.red_name
}

export function progress(room: Room, color: Color) {
  return color === 'blue' ? room.blue_progress : room.red_progress
}

export function countdown(room: Room, now: number) {
  if (!room.starts_at || room.phase === 'lobby' || room.phase === 'finished') return ''
  const remaining = Date.parse(room.starts_at) - now
  if (remaining > 0) return String(Math.min(room.countdown_seconds ?? raceTiming.countdown.initial, Math.ceil(remaining / 1000)))
  return remaining > -750 ? 'БЕ-Е-Е!' : ''
}

export function raceSeconds(room: Room, now: number) {
  const duration = room.race_seconds ?? raceTiming.race.initial
  return room.ends_at ? Math.min(duration, Math.max(0, (Date.parse(room.ends_at) - now) / 1000)) : duration
}

export function appLink(path: string) {
  const origin = import.meta.env.VITE_PUBLIC_URL?.trim() || location.origin
  return new URL(path, origin).href
}

export function joinLink(code: string) {
  return appLink('/join/' + code)
}
