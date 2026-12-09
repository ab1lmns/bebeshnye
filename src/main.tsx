import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import QRCode from 'qrcode'
import {
  appLink, colors, countdown, errorText, joinLink, online, playerName, progress, raceSeconds, raceTiming,
  rpc, supabase, useClock, useRoom, type Color, type Room, type Presence,
} from './race'
import { useMicrophone } from './microphone'
import { colorName, Garland, Snowfall, Track } from './track'
import { useRaceSound } from './sound'
import type { Session } from '@supabase/supabase-js'
import './styles.css'

function useSession() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(Boolean(supabase))
  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, value) => {
      setSession(value)
      setLoading(false)
    })
    return () => data.subscription.unsubscribe()
  }, [])
  return { session, loading }
}

function Mark() {
  return <span className="mark" aria-hidden="true">❄</span>
}

function Header({ code, view = 'host' }: { code?: string; view?: 'host' | 'screen' | 'join' }) {
  return <>
    <Snowfall layer="site" />
    <header className="site-header">
      <a className="brand" href="/"><Mark /><span>Бебешные <b>гонки</b></span></a>
      {code && view !== 'join' && <nav aria-label="Экраны игры">
        <a className={view === 'host' ? 'current' : ''} href="/host">Ведущий</a>
        <a className={view === 'screen' ? 'current' : ''} href={'/screen/' + code}>Проектор</a>
      </nav>}
    </header>
  </>
}

const introSeenKey = 'bebeshnye-intro-seen'

function shouldShowIntro() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  try { return sessionStorage.getItem(introSeenKey) !== '1' }
  catch { return true }
}

function VideoIntro({ onFinish }: { onFinish: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [muted, setMuted] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [needsPlay, setNeedsPlay] = useState(false)

  useEffect(() => {
    let active = true
    void video.current?.play().catch(error => {
      if (active && error.name === 'NotAllowedError') setNeedsPlay(true)
    })
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onFinish() }
    window.addEventListener('keydown', escape)
    return () => {
      active = false
      window.removeEventListener('keydown', escape)
    }
  }, [onFinish])

  useEffect(() => {
    if (playing || needsPlay) return
    const timer = window.setTimeout(onFinish, 6500)
    return () => window.clearTimeout(timer)
  }, [playing, needsPlay, onFinish])

  function toggleSound() {
    if (!video.current) return
    const next = !video.current.muted
    video.current.muted = next
    setMuted(next)
    if (video.current.paused) void video.current.play().catch(() => setNeedsPlay(true))
  }

  return <main className="video-intro" aria-label="Видеоинтро">
    <video
      ref={video}
      src={import.meta.env.BASE_URL + 'intro.mp4'}
      poster={import.meta.env.BASE_URL + 'intro-poster.jpg'}
      autoPlay muted={muted} playsInline preload="auto" aria-label="Новогоднее интро Бебешных гонок"
      onPlaying={() => { setPlaying(true); setNeedsPlay(false) }}
      onWaiting={() => setPlaying(false)}
      onEnded={onFinish} onError={onFinish}
    />
    {needsPlay && <button className="primary video-intro-play" type="button"
      onClick={() => void video.current?.play().catch(onFinish)}>Смотреть интро</button>}
    <div className="video-intro-controls">
      <button className="secondary" type="button" onClick={toggleSound}>
        <span aria-hidden="true">♫</span>{muted ? 'Включить звук' : 'Выключить звук'}
      </button>
      <button className="secondary" type="button" onClick={onFinish}>Пропустить</button>
    </div>
  </main>
}

function Intro() {
  const [visible, setVisible] = useState(shouldShowIntro)
  const finish = useCallback(() => {
    try { sessionStorage.setItem(introSeenKey, '1') } catch { /* Storage can be blocked. */ }
    setVisible(false)
  }, [])

  if (visible) return <VideoIntro onFinish={finish} />
  return <div className="intro-shell">
    <Snowfall layer="site" />
    <Garland />
    <main className="intro">
      <div className="intro-content">
        <div className="eyebrow"><span>✦</span> НОВОГОДНЯЯ ИГРА</div>
        <h1>Бебешные <em>гонки</em></h1>
        <p>Два игрока и два козла. Чем громче ваше «Бе-е-е!», тем быстрее бежит козёл.</p>
        <div className="intro-actions">
          <a className="primary button" href="/host">Играть</a>
        </div>
      </div>
    </main>
  </div>
}

function QR({ code }: { code: string }) {
  const [source, setSource] = useState('')
  useEffect(() => {
    let active = true
    void QRCode.toDataURL(joinLink(code), { width: 640, margin: 4, errorCorrectionLevel: 'M' })
      .then(value => { if (active) setSource(value) }).catch(() => { if (active) setSource('') })
    return () => { active = false }
  }, [code])
  return <div className="qr">{source ? <img src={source} alt={'QR-код для входа в комнату ' + code} /> : 'Готовим QR…'}</div>
}

function RoomCode({ code }: { code: string }) {
  return <div className="room-code"><small>КОД КОМНАТЫ</small><b>{code}</b></div>
}

function Status({ children }: { children: ReactNode }) {
  return <p className="status" role="status">{children}</p>
}

function AuthForm() {
  const [registering, setRegistering] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState(() => {
    const callbackError = new URLSearchParams(location.hash.slice(1)).get('error_code')
    return callbackError === 'otp_expired' ? 'Ссылка подтверждения истекла. Запросите письмо ещё раз на вкладке «Регистрация».' : ''
  })

  function switchMode(next: boolean) {
    setRegistering(next)
    setConfirming(false)
    setNotice('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || pending) return
    const fields = new FormData(event.currentTarget)
    const address = email.trim()
    const password = String(fields.get('password') ?? '')
    setPending(true)
    setNotice('')
    try {
      if (confirming) {
        const { error } = await supabase.auth.resend({
          type: 'signup', email: address, options: { emailRedirectTo: appLink('/host') },
        })
        if (error) throw error
        setNotice('Запросили новое письмо.')
      } else if (registering) {
        const { data, error } = await supabase.auth.signUp({
          email: address, password, options: { emailRedirectTo: appLink('/host') },
        })
        if (error) throw error
        if (!data.session) setConfirming(true)
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: address, password })
        if (error) throw error
      }
    } catch (failure) {
      setNotice(errorText(failure))
    } finally { setPending(false) }
  }

  return <>
    <div className="auth-mode" aria-label="Действия с аккаунтом">
      <button type="button" aria-pressed={!registering} disabled={pending} onClick={() => switchMode(false)}>Вход</button>
      <button type="button" aria-pressed={registering} disabled={pending} onClick={() => switchMode(true)}>Регистрация</button>
    </div>
    <form className="stack" onSubmit={submit}>
      {confirming ? <div className="auth-confirmation">
        <h2>Подтвердите почту</h2>
        <p>Откройте ссылку из письма на <strong>{email.trim()}</strong>. Если у вас уже есть аккаунт, выберите «Вход».</p>
      </div> : <>
        <label>Электронная почта<input name="email" type="email" placeholder="name@example.com"
          value={email} onChange={event => setEmail(event.target.value)} autoComplete="username" required /></label>
        <label>Пароль<input key={String(registering)} name="password" type="password"
          placeholder={registering ? 'От 8 символов' : 'Ваш пароль'} minLength={registering ? 8 : undefined}
          autoComplete={registering ? 'new-password' : 'current-password'} required /></label>
      </>}
      <button className="primary" disabled={pending}>{pending ? 'Подождите…' :
        confirming ? 'Отправить письмо ещё раз' : registering ? 'Зарегистрироваться' : 'Войти как ведущий'}</button>
      {confirming && <button className="text-button" type="button" disabled={pending}
        onClick={() => switchMode(true)}>Изменить адрес</button>}
      {notice && <Status>{notice}</Status>}
    </form>
  </>
}

function RoomControls({ room, presence, now, act }: { room: Room; presence: Presence; now: number; act: (action: string) => Promise<void> }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const canStart = colors.every(color => presence[color]?.ready && online(presence, color, now, room.phase))
  const active = room.phase === 'countdown' || room.phase === 'racing'

  async function run(action: string) {
    setError('')
    setPending(true)
    try { await act(action) } catch (failure) { setError(errorText(failure)) }
    finally { setPending(false) }
  }

  return <section className="card players">
    <h2>Участники <small>{colors.filter(color => playerName(room, color)).length} / 2</small></h2>
    {colors.map(color => {
      const name = playerName(room, color)
      const connected = online(presence, color, now, room.phase)
      return <div className={'participant ' + color} key={color}>
        <span className="color-dot" />
        <div><b>{name || colorName[color]}</b><small>{
          !name ? 'Свободное место' : room.phase === 'finished' ? 'Заезд завершён' :
          !connected ? 'Нет сигнала' : presence[color]?.ready ? 'Готов' : 'Проверяет микрофон'
        }</small></div>
        {name && room.phase === 'lobby' && <button className="icon-button" disabled={pending}
          title="Освободить место" aria-label={'Освободить место: ' + name} onClick={() => void run('release_' + color)}>×</button>}
      </div>
    })}
    {room.phase === 'lobby' && <button className="primary" disabled={!canStart || pending} onClick={() => void run('start')}>Начать</button>}
    {active && <p className="quiet-text">{room.phase === 'countdown' ? 'Идёт отсчёт' : 'Идёт заезд'}</p>}
    {room.phase === 'finished' && <button className="primary" disabled={pending}
      onClick={() => void run('repeat')}>Повторить с этими игроками</button>}
    {!active && (room.blue_name || room.red_name) && <button className="secondary" disabled={pending}
      onClick={() => void run('new_pair')}>Новая пара</button>}
    {error && <Status>{error}</Status>}
  </section>
}

function RoomSettings({ room, onSaved }: { room: Room; onSaved: () => void }) {
  const race = room.race_seconds ?? raceTiming.race.initial
  const countdownDuration = room.countdown_seconds ?? raceTiming.countdown.initial
  const supported = room.race_seconds !== undefined && room.countdown_seconds !== undefined
  const [raceInput, setRaceInput] = useState(String(race))
  const [countdownInput, setCountdownInput] = useState(String(countdownDuration))
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState('')
  const changed = String(race) !== raceInput || String(countdownDuration) !== countdownInput

  useEffect(() => {
    setRaceInput(String(race))
    setCountdownInput(String(countdownDuration))
  }, [race, countdownDuration])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!changed || pending) return
    setPending(true)
    setStatus('')
    try {
      await rpc('race_configure', {
        p_code: room.code, p_round: room.round_id,
        p_race_seconds: Number(raceInput), p_countdown_seconds: Number(countdownInput),
      })
      setStatus('Настройки сохранены')
      onSaved()
    } catch (failure) {
      setStatus(errorText(failure))
    } finally { setPending(false) }
  }

  return <section className="card room-settings">
    <h2>Настройки заезда</h2>
    {!supported ? <p>Время заезда пока 12 с, отсчёт 3 с. Примените миграцию настроек в Supabase, чтобы менять время.</p> :
      room.phase !== 'lobby' ? <p>Заезд — до {race} с. Отсчёт — {countdownDuration} с. Изменения доступны в лобби.</p> :
        <form onSubmit={save}>
          <div className="timing-fields">
            <label>Время заезда, с
              <input type="number" inputMode="numeric" step={1} min={raceTiming.race.min} max={raceTiming.race.max}
                value={raceInput} onChange={event => { setRaceInput(event.target.value); setStatus('') }} required disabled={pending} />
            </label>
            <label>Отсчёт до старта, с
              <input type="number" inputMode="numeric" step={1} min={raceTiming.countdown.min} max={raceTiming.countdown.max}
                value={countdownInput} onChange={event => { setCountdownInput(event.target.value); setStatus('') }} required disabled={pending} />
            </label>
          </div>
          <div className="settings-actions">
            <button className="primary" disabled={pending || !changed}>{pending ? 'Сохраняем…' : 'Сохранить'}</button>
            <button type="button" className="text-button" disabled={pending ||
              (raceInput === String(raceTiming.race.initial) && countdownInput === String(raceTiming.countdown.initial))}
              onClick={() => {
                setRaceInput(String(raceTiming.race.initial))
                setCountdownInput(String(raceTiming.countdown.initial))
                setStatus('')
              }}>По умолчанию</button>
          </div>
          {status && <Status>{status}</Status>}
        </form>}
  </section>
}

function Invite({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const [showURL, setShowURL] = useState(false)
  const [showLargeQR, setShowLargeQR] = useState(false)
  const enlarged = useRef<HTMLDialogElement>(null)
  async function copy() {
    try { await navigator.clipboard.writeText(joinLink(code)); setCopied(true) }
    catch { setShowURL(true) }
  }
  return <section className="card invite">
    <h2>Пригласите гостей</h2>
    <QR code={code} />
    <RoomCode code={code} />
    <button className="secondary" type="button" aria-haspopup="dialog" onClick={() => {
      enlarged.current?.showModal()
      setShowLargeQR(true)
    }}>Увеличить QR</button>
    <button className="secondary" onClick={() => void copy()}>{copied ? 'Ссылка скопирована' : 'Скопировать ссылку'}</button>
    {showURL && <label>Ссылка для гостей<input readOnly value={joinLink(code)} onFocus={event => event.target.select()} /></label>}
    <a className="secondary button" href={'/screen/' + code} target="_blank" rel="noopener">Открыть экран для проектора</a>
    <dialog className="card enlarged-qr" ref={enlarged} aria-labelledby="enlarged-qr-title" onClose={() => setShowLargeQR(false)}>
      <h2 id="enlarged-qr-title">Сканируйте QR</h2>
      {showLargeQR && <QR code={code} />}
      <RoomCode code={code} />
      <form method="dialog"><button className="secondary">Закрыть</button></form>
    </dialog>
  </section>
}

function Host() {
  const { session, loading } = useSession()
  if (session) return <HostRoom key={session.user.id} hostId={session.user.id} />

  return <div className="shell">
    <Header />
    <main className="entry-main">
      <section className="card entry-card">
        <Mark />
        <h1>Аккаунт ведущего</h1>
        {loading ? <Status>Проверяем вход…</Status> : supabase ? <AuthForm /> :
          <Status>Подключите Supabase, чтобы войти.</Status>}
      </section>
    </main>
  </div>
}

function HostRoom({ hostId }: { hostId: string }) {
  const [code, setCode] = useState('')
  const [checking, setChecking] = useState(true)
  const [verified, setVerified] = useState(false)
  const [lookupAttempt, setLookupAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connection = useRoom(code, hostId, true)
  const now = useClock(connection.offset)
  const room = connection.room

  useEffect(() => {
    let active = true
    void rpc<string | null>('race_host_room', { p_create: false }).then(value => {
      if (!active) return
      setCode(value ?? '')
      setVerified(true)
    }).catch(failure => { if (active) setError(errorText(failure)) })
      .finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [lookupAttempt])

  async function createRoom() {
    setBusy(true)
    setError('')
    try { setCode(await rpc<string>('race_host_room', { p_create: true })) }
    catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  async function signOut() {
    setError('')
    const { error: failure } = await supabase!.auth.signOut()
    if (failure) setError(errorText(failure))
  }

  if (!room) return <div className="shell">
    <Header />
    <main className="entry-main">
      <section className="card entry-card">
        <Mark />
        <h1>Комната ведущего</h1>
        {checking || code ? <Status>{connection.error || 'Загружаем комнату…'}</Status> : verified ? <>
          <p>Создайте комнату, чтобы открыть трассу и получить QR для гостей.</p>
          <button className="primary" disabled={busy} onClick={() => void createRoom()}>
            {busy ? 'Создаём…' : 'Создать комнату'}
          </button>
        </> : <button className="secondary" onClick={() => {
          setError('')
          setChecking(true)
          setLookupAttempt(attempt => attempt + 1)
        }}>Повторить проверку доступа</button>}
        {error && <Status>{error}</Status>}
        <button className="text-button" onClick={() => void signOut()}>Выйти из аккаунта</button>
      </section>
    </main>
  </div>

  return <div className="shell">
    <Header code={code} />
    <main className="host-main">
      <div className="title-group">
        <div className="eyebrow"><span>❄</span> БЕБЕШНЫЕ ГОНКИ</div>
        <h1>Пульт <em>ведущего</em></h1>
      </div>
      <div className="dashboard">
        <div className="preview-column">
          <Track room={room} now={now}>
            <div className="track-foot">
              <span><i className={'status-dot ' + (connection.live ? 'on' : '')} />
                {connection.live ? 'Экран на связи' : 'Подключаем экран…'}</span>
              <span>Две дорожки · до {room.race_seconds ?? raceTiming.race.initial} с</span>
            </div>
          </Track>
          {connection.error && <Status>{connection.error}</Status>}
          <RoomSettings key={room.round_id} room={room} onSaved={connection.refresh} />
          <div className="game-steps" aria-label="Как играть">
            <div><span aria-hidden="true">▦</span><p><b>Сканируйте QR</b><small>Два игрока с телефонов</small></p></div>
            <div><span aria-hidden="true">▥</span><p><b>Проверьте микрофоны</b><small>Сначала тишина, затем «Бе-е-е»</small></p></div>
            <div><span aria-hidden="true">⚑</span><p><b>Кричите наперегонки</b><small>Голос разгоняет козла</small></p></div>
          </div>
        </div>
        <aside className="sidebar">
          <Invite code={code} />
          <RoomControls room={room} presence={connection.presence} now={now} act={action => rpc('race_host_action', {
            p_code: code, p_round: room.round_id, p_action: action,
          })} />
          {error && <Status>{error}</Status>}
          <button className="text-button" onClick={() => void signOut()}>Выйти из аккаунта</button>
        </aside>
      </div>
    </main>
    <footer className="site-footer"><span>❄</span> Бебешные гонки</footer>
  </div>
}

function Projector({ code }: { code: string }) {
  const connection = useRoom(code)
  const now = useClock(connection.offset)
  const room = connection.room
  const audio = useRaceSound(room, now)
  const inLobby = room?.phase === 'lobby'

  return <div className={room ? "shell projector-shell with-scene" : "shell projector-shell"}>
    <Header code={room?.code} view="screen" />
    <main className={'projector' + (inLobby ? ' projector-lobby' : '')}>
      <div className="projector-title">
        <div>
          <div className="eyebrow"><span>❄</span> НОВОГОДНЯЯ ГОНКА</div>
          <h1>{inLobby ? <>На <em>старт!</em></> : room?.phase === 'finished' ? 'Финиш!' :
            room?.phase === 'racing' ? <>Бе-е-е, <em>вперёд!</em></> : 'Бебешные гонки'}</h1>
        </div>
        {room && <button className="secondary sound-switch" type="button" aria-pressed={audio.enabled}
          onClick={() => void audio.toggle()}>
          <span aria-hidden="true">♫</span>{audio.enabled ? 'Звук включён' : 'Включить звук'}
        </button>}
      </div>
      {connection.error && <Status>{connection.error}</Status>}
      {audio.unavailable && <Status>Звук недоступен в этом браузере.</Status>}
      {!room && !connection.error && <Status>{supabase ? 'Открываем комнату…' : 'Подключите Supabase, чтобы открыть комнату.'}</Status>}
      {room && (inLobby ? <section className="card projector-invite">
        <QR code={code} />
        <div className="projector-invite-details">
          <h2>Сканируйте QR</h2>
          <RoomCode code={code} />
          <ul className="lobby-seats" aria-label="Участники">
            {colors.map(color => <li className={'participant ' + color} key={color}>
              <span className="color-dot" aria-hidden="true" />
              {playerName(room, color) || 'Свободное место'}
            </li>)}
          </ul>
        </div>
      </section> : <div className="projector-grid"><Track room={room} now={now} /></div>)}
    </main>
  </div>
}

function GuestRace({ room, color, now, offset, refresh }: {
  room: Room; color: Color; now: number; offset: number; refresh: () => void
}) {
  const mic = useMicrophone()
  const { readLevel, stop, stage } = mic
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const { code, round_id: round, phase, starts_at: start, ends_at: end } = room
  const isReady = stage === 'ready'
  const offsetRef = useRef(offset)
  offsetRef.current = offset

  useEffect(() => {
    if (phase === 'finished') { stop(); return }
    let active = true
    let inFlight = false
    const args = { p_code: code, p_round: round }
    function send() {
      if (inFlight || document.hidden || !navigator.onLine) return
      const serverTime = Date.now() + offsetRef.current
      const racing = start && serverTime >= Date.parse(start)
      if (racing && (!isReady || (end && serverTime >= Date.parse(end)))) return
      inFlight = true
      const request = racing
        ? rpc('race_submit', { ...args, p_level: readLevel() })
        : rpc('race_presence', { ...args, p_ready: isReady })
      void request.then(() => { if (active) setError('') }).catch(failure => {
        if (active) setError(errorText(failure))
      }).finally(() => { inFlight = false })
    }
    send()
    const timer = window.setInterval(send, phase === 'lobby' ? 1750 : 250)
    const update = () => send()
    window.addEventListener('online', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('online', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [code, round, phase, start, end, isReady, readLevel, stop])

  async function leave() {
    setLeaving(true)
    try { await rpc('race_leave', { p_code: code, p_round: round }); stop(); refresh() }
    catch (failure) { setError(errorText(failure)) }
    finally { setLeaving(false) }
  }

  const signal = countdown(room, now)
  const outcome = room.winner === 'tie' ? 'Ничья!' : room.winner === color ? 'Вы победили!' :
    room.winner ? 'Победитель: ' + playerName(room, room.winner) : 'Заезд завершён'
  const number = Math.round(progress(room, color) * 100)
  const test = stage === 'quiet' ? 'Помолчите…' : stage === 'voice' ? 'Скажите «Бе-е-е!»' : ''
  const showMicButton = !['requesting', 'quiet', 'voice'].includes(stage)
  return <section className={'card guest-card ' + color}>
    <div className="guest-color"><i className="color-dot" />{colorName[color]}</div>
    <h1>{playerName(room, color)}</h1>
    <Track room={room} now={now} color={color} />
    {phase === 'finished' ? <>
      <h2 className="phone-result">{outcome}</h2>
      <p>Ведущий может открыть следующий заезд.</p>
    </> : <>
      <div className="phone-message" role="status" aria-live="polite">
        {signal || (phase === 'racing' ? 'Кричите «Бе-е-е»!' : test || (isReady ? 'Готов' : 'Проверка микрофона'))}
      </div>
      <label className="meter-label">Громкость <span>{Math.round(mic.level * 100)}%</span></label>
      <meter min="0" max="1" value={mic.level} aria-label="Громкость" />
      {test && <p>{stage === 'quiet' ? 'Измеряем фоновый шум зала.' : 'Протяните звук до конца проверки.'}</p>}
      {phase === 'racing' && <p>Осталось {Math.ceil(raceSeconds(room, now))} с</p>}
      {mic.message && <Status>{mic.message}</Status>}
      {stage === 'requesting' && <p>Разрешите доступ к микрофону в браузере.</p>}
      {showMicButton && !(isReady && phase !== 'lobby') && <button className={isReady ? 'secondary' : 'primary'}
        onClick={() => void mic.start()}>
        {isReady || stage === 'error' ? 'Повторить проверку' : 'Включить микрофон'}
      </button>}
      {isReady && phase === 'lobby' && <p>Ждите старта. Держите игру открытой.</p>}
    </>}
    <label className="meter-label">Дистанция <span>{number}%</span></label>
    <progress max="100" value={number} aria-label="Дистанция" />
    {phase === 'lobby' && <button className="text-button" disabled={leaving} onClick={() => void leave()}>Выйти из комнаты</button>}
    {error && <Status>{error}</Status>}
  </section>
}

function Guest({ code }: { code: string }) {
  const { session, loading } = useSession()
  const connection = useRoom(supabase && !loading ? code : '', session?.user.id)
  const now = useClock(connection.offset)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const { room, seat } = connection
  const full = Boolean(room?.blue_name && room.red_name)

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || pending) return
    const name = String(new FormData(event.currentTarget).get('name')).trim()
    setPending(true)
    setError('')
    try {
      if (!session) {
        const { error: failure } = await supabase.auth.signInAnonymously()
        if (failure) throw failure
      }
      await rpc('race_join', { p_code: code, p_name: name })
      connection.refresh()
    } catch (failure) {
      setError(errorText(failure))
      connection.refresh()
    } finally { setPending(false) }
  }

  return <div className={room ? 'shell guest-shell with-scene' : 'shell guest-shell'}>
    <Header view="join" />
    <main className="guest-main">
      {!supabase ? <section className="card guest-card"><h1>Комната {code}</h1><Status>Игра ожидает настройки Supabase.</Status></section> :
        room && seat && playerName(room, seat) ? <GuestRace key={room.round_id + seat} room={room} color={seat}
          now={now} offset={connection.offset} refresh={connection.refresh} /> :
          <section className="card guest-card">
            <div className="eyebrow">КОМНАТА {code}</div>
            <h1>{full ? 'Места заняты' : 'На старт!'}</h1>
            {room && full ? <p>Игра примет новых участников, когда ведущий откроет следующую пару.</p> :
              room && room.phase === 'lobby' ? <form className="stack" onSubmit={join}>
                <label>Ваше имя<input name="name" autoComplete="nickname" placeholder="Как вас зовут?" maxLength={24} required /></label>
                <button className="primary" disabled={pending}>{pending ? 'Занимаем место…' : 'Присоединиться'}</button>
              </form> : room ? <p>Подождите, пока ведущий откроет новую пару.</p> :
                !connection.error && <p>Открываем комнату…</p>}
            {connection.error && <Status>{connection.error}</Status>}
            {error && <Status>{error}</Status>}
          </section>}
    </main>
  </div>
}

function App() {
  const path = location.pathname.replace(/\/+$/, '') || '/'
  if (path === '/') return <Intro />
  if (path === '/host') return <Host />
  const route = /^\/(screen|join)\/([a-f0-9]{6})$/i.exec(path)
  if (route?.[1].toLowerCase() === 'screen') return <Projector code={route[2].toUpperCase()} />
  if (route?.[1].toLowerCase() === 'join') return <Guest code={route[2].toUpperCase()} />
  return <div className="shell"><Header /><main className="guest-main"><section className="card guest-card">
    <h1>Страница не найдена</h1><a className="primary button" href="/host">К пульту ведущего</a>
  </section></main></div>
}

createRoot(document.getElementById('root')!).render(<App />)
