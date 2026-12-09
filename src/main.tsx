import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import QRCode from 'qrcode'
import {
  blankRoom, colors, countdown, errorText, joinLink, online, playerName, progress, raceSeconds,
  rpc, supabase, useClock, useRoom, type Color, type Room, type Presence,
} from './race'
import { useMicrophone } from './microphone'
import { colorName, Track } from './track'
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
  return <header className="site-header">
    <a className="brand" href="/host"><Mark /><span>Бебешные гонки</span></a>
    {view !== 'join' && <nav aria-label="Экраны игры">
      <a className={view === 'host' ? 'current' : ''} href="/host">Ведущий</a>
      <a className={view === 'screen' ? 'current' : ''} href={'/screen/' + (code || 'demo')}>Проектор</a>
    </nav>}
  </header>
}

function QR({ code }: { code: string }) {
  const [source, setSource] = useState('')
  useEffect(() => {
    let active = true
    void QRCode.toDataURL(joinLink(code), { width: 420, margin: 3, errorCorrectionLevel: 'M' })
      .then(value => { if (active) setSource(value) }).catch(() => { if (active) setSource('') })
    return () => { active = false }
  }, [code])
  return <div className="qr">{source ? <img src={source} alt={'QR-код для входа в комнату ' + code} /> : 'Готовим QR…'}</div>
}

function Status({ children }: { children: ReactNode }) {
  return <p className="status" role="status">{children}</p>
}

function AuthForm() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || pending) return
    const fields = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    const { error: failure } = await supabase.auth.signInWithPassword({
      email: String(fields.get('email')), password: String(fields.get('password')),
    }).catch(failure => ({ error: failure }))
    if (failure) setError(errorText(failure))
    setPending(false)
  }
  return <form className="stack auth-form" onSubmit={signIn}>
    <label>Электронная почта<input name="email" type="email" placeholder="name@example.com" autoComplete="username" required /></label>
    <label>Пароль<input name="password" type="password" placeholder="Ваш пароль" autoComplete="current-password" required /></label>
    <button className="primary" disabled={pending}>{pending ? 'Входим…' : 'Войти как ведущий'}</button>
    {error && <Status>{error}</Status>}
  </form>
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

function Invite({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const [showURL, setShowURL] = useState(false)
  async function copy() {
    try { await navigator.clipboard.writeText(joinLink(code)); setCopied(true) }
    catch { setShowURL(true) }
  }
  return <section className="card invite">
    <h2>Пригласите гостей</h2>
    <QR code={code} />
    <div className="room-code"><small>КОД КОМНАТЫ</small><b>{code}</b></div>
    <button className="secondary" onClick={() => void copy()}>{copied ? 'Ссылка скопирована' : 'Скопировать ссылку'}</button>
    {showURL && <label>Ссылка для гостей<input readOnly value={joinLink(code)} onFocus={event => event.target.select()} /></label>}
    <a className="secondary button" href={'/screen/' + code} target="_blank" rel="noopener">Открыть экран для проектора</a>
  </section>
}

function Host() {
  const { session, loading } = useSession()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connection = useRoom(session ? code : '', session?.user.id, true)
  const now = useClock(connection.offset)
  const room = connection.room

  useEffect(() => {
    if (!session) return
    let active = true
    setError('')
    void rpc<string | null>('race_host_room', { p_create: false }).then(value => {
      if (active) setCode(value ?? '')
    }).catch(failure => { if (active) setError(errorText(failure)) })
    return () => { active = false }
  }, [session?.user.id])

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
    if (failure) { setError(errorText(failure)); return }
    setCode('')
  }

  return <div className="shell">
    <Header code={session ? code : undefined} />
    <main className="host-main">
      <div className="title-group">
        <div className="eyebrow"><span>✦</span> НОВОГОДНЯЯ ИГРА</div>
        <h1>Бебешные <em>гонки</em></h1>
        <p>Кричи громче. Беги быстрее.</p>
      </div>
      <div className="dashboard">
        <div className="preview-column">
          <Track room={room ?? blankRoom} now={now}>
            <div className="track-foot">
              <span><i className={'status-dot ' + (connection.live ? 'on' : '')} />
                {room ? connection.live ? 'Экран на связи' : 'Подключаем экран…' : 'Предпросмотр трассы'}</span>
              {!room && <a href="/screen/demo">Демо-заезд <span aria-hidden="true">▶</span></a>}
              {room && <span>Две дорожки · до 12 секунд</span>}
            </div>
          </Track>
          {connection.error && <Status>{connection.error}</Status>}
          <div className="game-steps" aria-label="Как играть">
            <div><span aria-hidden="true">▦</span><p><b>Сканируйте QR</b><small>Два игрока с телефонов</small></p></div>
            <div><span aria-hidden="true">▥</span><p><b>Проверьте микрофоны</b><small>Сначала тишина, затем «Бе-е-е»</small></p></div>
            <div><span aria-hidden="true">⚑</span><p><b>Кричите наперегонки</b><small>Голос разгоняет козла</small></p></div>
          </div>
        </div>
        <aside className="sidebar">
          {session && code && room ? <>
            <Invite code={code} />
            <RoomControls room={room} presence={connection.presence} now={now} act={action => rpc('race_host_action', {
              p_code: code, p_round: room.round_id, p_action: action,
            })} />
          </> : <section className="card host-card">
            <span className="card-symbol" aria-hidden="true">⚑</span>
            <h2>Пульт ведущего</h2>
            <p>Войдите, чтобы открыть комнату и пригласить двух игроков.</p>
            {loading ? <Status>Проверяем вход…</Status> : !supabase ?
              <div className="stack">
                <div className="setup-note"><i className="status-dot" /> Supabase ожидает настройки</div>
                <a className="primary button" href="/screen/demo">Открыть демо-заезд</a>
              </div> : session ?
                <button className="primary" disabled={busy || Boolean(code)} onClick={() => void createRoom()}>
                  {code ? 'Загружаем комнату…' : busy ? 'Создаём…' : 'Создать комнату'}
                </button> : <AuthForm />}
          </section>}
          {error && <Status>{error}</Status>}
          {session && <button className="text-button" onClick={() => void signOut()}>Выйти из аккаунта</button>}
        </aside>
      </div>
    </main>
    <footer className="site-footer"><span>❄</span> Бебешные гонки</footer>
  </div>
}

function Projector({ code }: { code: string }) {
  const demo = code === 'DEMO'
  const connection = useRoom(demo ? '' : code)
  const now = useClock(connection.offset)
  const [demoStart, setDemoStart] = useState(0)
  const elapsed = (now - demoStart) / 1000
  const isRunning = demoStart > 0
  const demoPhase = !isRunning ? 'lobby' : elapsed < 0 ? 'countdown' : elapsed < 9.2 ? 'racing' : 'finished'
  const demoRoom: Room = {
    ...blankRoom, phase: demoPhase, blue_name: 'Синий козёл', red_name: 'Красный козёл',
    starts_at: isRunning ? new Date(demoStart).toISOString() : null,
    ends_at: isRunning ? new Date(demoStart + 12000).toISOString() : null,
    blue_progress: isRunning ? Math.max(0, Math.min(1, elapsed / 9.2)) : 0,
    red_progress: isRunning ? Math.max(0, Math.min(0.89, elapsed / 10.3)) : 0,
    winner: demoPhase === 'finished' ? 'blue' : null,
  }
  const room = demo ? demoRoom : connection.room

  return <div className="shell projector-shell">
    <Header code={demo ? undefined : code} view="screen" />
    <main className="projector">
      <div className="projector-title">
        <div className="eyebrow"><span>✦</span> {demo ? 'ДЕМО-ЗАЕЗД' : 'БЕБЕШНЫЕ ГОНКИ'}</div>
        <h1>{room?.phase === 'lobby' && !demo ? 'На старт!' : 'Бебешные гонки'}</h1>
      </div>
      {connection.error && <Status>{connection.error}</Status>}
      {!room && !connection.error && <Status>{supabase ? 'Открываем комнату…' : 'Подключите Supabase, чтобы открыть комнату.'}</Status>}
      {room && <div className={'projector-grid ' + (room.phase === 'lobby' && !demo ? 'with-invite' : '')}>
        <Track room={room} now={now} />
        {room.phase === 'lobby' && !demo && <section className="card projector-invite">
          <h2>Сканируйте QR</h2>
          <QR code={code} />
          <div className="room-code"><small>КОД КОМНАТЫ</small><b>{code}</b></div>
        </section>}
      </div>}
      {demo && (demoPhase === 'lobby' || demoPhase === 'finished') && <button className="primary demo-button"
        onClick={() => setDemoStart(Date.now() + 3000)}>{demoPhase === 'lobby' ? 'Запустить демо' : 'Повторить демо'}</button>}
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

  return <div className="shell guest-shell">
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
  if (path === '/' || path === '/host') return <Host />
  const route = /^\/(screen|join)\/([a-f0-9]{6}|demo)$/i.exec(path)
  if (route?.[1].toLowerCase() === 'screen') return <Projector code={route[2].toUpperCase()} />
  if (route?.[1].toLowerCase() === 'join' && route[2].toUpperCase() !== 'DEMO') return <Guest code={route[2].toUpperCase()} />
  return <div className="shell"><Header /><main className="guest-main"><section className="card guest-card">
    <h1>Страница не найдена</h1><a className="primary button" href="/host">К пульту ведущего</a>
  </section></main></div>
}

createRoot(document.getElementById('root')!).render(<App />)
