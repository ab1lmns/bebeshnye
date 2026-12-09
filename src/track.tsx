import { memo, useEffect, useRef } from 'react'
import { Goat } from './goat'
import { colors, countdown, playerName, progress, raceSeconds, type Color, type Room } from './race'

export const colorName = { blue: 'Синяя дорожка', red: 'Красная дорожка' }
export const Garland = memo(function Garland() {
  return <div className="garland" aria-hidden="true">
    {Array.from({ length: 21 }, (_, i) => <i key={i} style={{
      left: (2 + i * 4.8) + '%',
      top: (5 + Math.sin((i / 20) * Math.PI) * 22) + 'px',
      '--bulb': ['#ffdf84', '#56ebca', '#ff645f', '#9edbff'][i % 4],
      '--twinkle': (i % 5) * -0.7 + 's',
    } as React.CSSProperties} />)}
  </div>
})

export const Snowfall = memo(function Snowfall({ layer = 'track' }: { layer?: 'site' | 'track' | 'race' }) {
  const site = layer === 'site'
  const racing = layer === 'race'
  return <div className={'snowfall snow-' + layer} aria-hidden="true">
    {Array.from({ length: site ? 30 : 24 }, (_, i) => <i key={i} style={{
      '--snow-x': ((i * 47 + 3) % 100) + '%',
      '--snow-size': (i % 6 + (i % 3 === 0 ? 4 : 1)) + 'px',
      '--snow-speed': ((racing ? 3 : 8) + (i * 7 % 8)) + 's',
      '--snow-delay': -(i * 13 % 25) * .7 + 's',
      '--snow-opacity': (i % 3 === 0 ? .78 : .42),
    } as React.CSSProperties} />)}
  </div>
})

const hoofprints = Array.from({ length: 30 }, (_, index) => ({
  left: (index * 3.3 + 1) + '%',
  bottom: [6, 17, 23, 12][index % 4] + '%',
  transform: 'rotate(' + [20, 37, 46, 29][index % 4] + 'deg)',
}))

function Lane({ room, color, compact }: { room: Room; color: Color; compact: boolean }) {
  const fraction = progress(room, color)
  const surface = useRef<HTMLDivElement>(null)
  const movement = useRef({ at: 0, round: '', fraction: 0, speed: 0 })
  useEffect(() => {
    const previous = movement.current
    if (previous.round === room.round_id && fraction === previous.fraction) return
    const t = performance.now()
    const delta = previous.round === room.round_id ? fraction - previous.fraction : 0
    const speed = delta > 0 ? Math.min(1, .25 + delta * 5200 / Math.max(100, t - previous.at)) : 0
    movement.current = { at: t, round: room.round_id, fraction, speed }
  }, [fraction, room.round_id])
  const speed = room.phase === 'racing' && movement.current.round === room.round_id && performance.now() - movement.current.at < 460
    ? movement.current.speed : 0
  useEffect(() => {
    if (!speed) return
    for (const animation of surface.current?.getAnimations?.({ subtree: true }) ?? []) {
      if ('animationName' in animation && animation.animationName === 'ice-slide') {
        animation.updatePlaybackRate?.(.55 + speed * 1.25)
      }
    }
  }, [speed])
  const name = playerName(room, color)
  const percent = Math.round(fraction * 100)
  return <div className={'track-row ' + color}>
    {!compact && <div className="lane-heading">
      <span className="color-dot" aria-hidden="true" />
      <b>{name || colorName[color]}</b>
      {room.phase !== 'lobby' && <span className="lane-percent">{percent}%</span>}
    </div>}
    <div className={'lane' + (speed > 0 ? ' moving' : '')} aria-label={colorName[color] + ', ' + percent + '%'}
      style={{ '--lane-speed': speed } as React.CSSProperties}>
      <div className="lane-surface" ref={surface} aria-hidden="true">
        <div className="lane-texture" />
        <div className="lane-ruts" />
        <div className="lane-wind" />
      </div>
      <div className="start-line" />
      <div className="finish-line" />
      <div className="goat-range">
        <div className="hoof-trail" aria-hidden="true" style={{
          clipPath: 'inset(0 ' + (100 - Math.max(0, fraction * 100 - 2)) + '% 0 0)',
        }}>
          {hoofprints.map((style, index) => <i key={index} style={style} />)}
        </div>
        <div className={'runner ' + (room.phase === 'lobby' ? 'at-start' : '')} style={{ left: fraction * 100 + '%' }}>
          <Goat color={color} speed={speed} />
        </div>
      </div>
    </div>
  </div>
}

export function Track({ room, now, color, children }: { room: Room; now: number; color?: Color; children?: React.ReactNode }) {
  const signal = countdown(room, now)
  const launch = signal === 'БЕ-Е-Е!'
  const winner = room.winner
  const outcome = winner === 'tie' ? 'Ничья!' : winner ? playerName(room, winner) : ''
  return <section className={'track track-' + room.phase + (color ? ' personal-track' : '')}
    aria-label={color ? 'Ваша дорожка' : 'Зимняя трасса'}>
    <Snowfall layer={room.phase === 'racing' ? 'race' : 'track'} />
    {!color && <Garland />}
    {launch && <i className="start-flash" aria-hidden="true" />}
    {!color && <div className="track-top">
      <div><span aria-hidden="true">❄</span> ЗИМНЯЯ ТРАССА</div>
      {(room.phase === 'countdown' || room.phase === 'racing') && <b className="race-timer">{Math.ceil(raceSeconds(room, now))} с</b>}
    </div>}
    <div className="course">
      <div className="course-marks" aria-hidden="true">
        <span>СТАРТ</span>
        <div className="finish-gate"><b>ФИНИШ</b></div>
      </div>
      {(color ? [color] : colors).map(laneColor => <Lane room={room} color={laneColor} key={laneColor} compact={Boolean(color)} />)}
      {signal && !color && <div className="countdown" key={signal} role="status">{signal}</div>}
      {room.phase === 'finished' && outcome && !color && <div className={'winner ' + (winner ?? '')} role="status">
        <div className="confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, i) =>
          <i key={i} style={{ '--x': (i * 43 % 100) + '%', '--delay': (i % 6) * 90 + 'ms', '--confetti': ['#ffd468', '#8cd8ff', '#fc7492'][i % 3] } as React.CSSProperties} />)}</div>
        {winner && winner !== 'tie' && <Goat color={winner} celebrating />}
        <div>{winner !== 'tie' && <small>ПОБЕДИТЕЛЬ</small>}<strong>{outcome}</strong></div>
      </div>}
    </div>
    {children}
  </section>
}
