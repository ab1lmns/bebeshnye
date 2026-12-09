import { useEffect, useRef } from 'react'
import { colors, countdown, playerName, progress, raceSeconds, type Color, type Room } from './race'

export const colorName = { blue: 'Синяя дорожка', red: 'Красная дорожка' }
const palette = {
  blue: ['#55c9ff', '#297dff', '#143f95', '#c6f3ff'],
  red: ['#ff8585', '#ee4758', '#962d4c', '#ffdfd3'],
}

function Goat({ color, running = false }: { color: Color; running?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const [light, coat, shade, muzzle] = palette[color]
    const outline = '#111735'
    let frame = 0
    let lastPaint = -100
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

    function draw(time: number) {
      if (!ctx) return
      if (running && !reduced) frame = requestAnimationFrame(draw)
      if (time - lastPaint < 30) return
      lastPaint = time
      const cycle = running && !reduced ? time / 62 : 0
      const bounce = running && !reduced ? Math.sin(2 * cycle) * 2.5 : 0
      ctx.setTransform(2, 0, 0, 2, 0, 0)
      ctx.clearRect(0, 0, 128, 90)
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      const shape = (path: string, fill: string, stroke = outline, width = 2.5) => {
        const item = new Path2D(path)
        ctx.fillStyle = fill
        ctx.fill(item)
        if (width) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(item) }
      }
      const ellipse = (x: number, y: number, rx: number, ry: number, fill: string) => {
        ctx.beginPath()
        ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
        ctx.fillStyle = fill
        ctx.fill()
      }
      const leg = (x: number, y: number, swing: number, fill: string) => {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(swing)
        shape('M-5 -2 Q 1 -7 6 -1 L 5 13 L 8 19 Q 7 23 0 22 L-5 18 Z', fill)
        shape('M-4 16 Q1 17 6 16 L9 20 Q8 24 0 23 L-5 21 Z', outline, outline, 1)
        ctx.restore()
      }

      ellipse(59, 77, 40, 5, '#080e2c88')
      ctx.translate(0, bounce)
      const stride = running && !reduced ? 0.65 : 0.12
      leg(37, 51, Math.sin(cycle + 1.7) * stride, shade)
      leg(71, 52, Math.sin(cycle - 1.7) * stride, shade)
      shape('M31 45 Q16 46 12 33 Q14 28 20 34 Q26 37 34 36 Z', light)
      shape('M30 35 Q40 29 56 33 Q67 36 76 28 Q87 29 88 43 Q87 58 71 62 L45 62 Q27 60 25 50 Q23 43 30 35 Z', coat)
      shape('M30 40 Q42 34 54 38 Q59 42 53 45 Q40 48 31 45 Z', light, outline, 0)
      leg(44, 53, Math.sin(cycle - 0.9) * stride, coat)
      leg(77, 51, Math.sin(cycle + 2.2) * stride, coat)
      shape('M89 30 Q88 15 80 12 Q75 10 77 7 Q90 4 96 19 L98 28 Z', '#f1cb8e')
      shape('M99 28 Q101 14 94 13 Q90 11 94 8 Q107 9 106 22 L105 32 Z', '#ffe0a4')
      shape('M89 32 Q79 21 70 24 Q69 31 78 36 Q85 38 89 32 Z', light)
      shape('M85 30 Q92 21 103 25 Q113 28 115 36 Q125 40 122 46 Q120 53 106 52 L100 61 L96 55 L93 59 L92 49 Q83 43 85 30 Z', light)
      shape('M106 38 Q119 36 122 43 Q124 51 112 52 Q103 52 102 45 Q102 40 106 38 Z', muzzle, outline, 1.8)
      shape('M107 46 Q111 49 116 46', 'transparent', shade, 1.5)
      ellipse(117, 42, 2.1, 1.35, outline)
      ellipse(98, 35, 4.8, 5.5, '#fff5ed')
      ellipse(99.6, 35.8, 2.7, 3.7, outline)
      ellipse(100.4, 34.4, 1, 1, 'white')
      shape('M81 41 Q87 48 95 46 L95 51 Q87 55 79 48 Z', shade, outline, 1.5)
      ellipse(88, 52, 3.2, 3.3, '#ffd06c')
    }
    draw(0)
    return () => cancelAnimationFrame(frame)
  }, [color, running])
  return <canvas ref={canvas} width={256} height={180} className="goat" aria-hidden="true" />
}

export function Garland() {
  return <div className="garland" aria-hidden="true">
    {Array.from({ length: 21 }, (_, i) => <i key={i} style={{
      left: (2 + i * 4.8) + '%',
      top: (5 + Math.sin((i / 20) * Math.PI) * 22) + 'px',
      '--bulb': ['#ffd470', '#64d8f3', '#f98bad', '#b9a0ff'][i % 4],
    } as React.CSSProperties} />)}
  </div>
}

function Lane({ room, color }: { room: Room; color: Color }) {
  const fraction = progress(room, color)
  const stoodAt = useRef(0)
  const movedAt = useRef(0)
  useEffect(() => {
    if (fraction !== stoodAt.current) {
      stoodAt.current = fraction
      movedAt.current = Date.now()
    }
  }, [fraction])
  const running = room.phase === 'racing' && fraction > 0 &&
    (fraction !== stoodAt.current || Date.now() - movedAt.current < 410)
  return <div className={'track-row ' + color}>
    <div className="lane-heading"><span className="color-dot" />{playerName(room, color) || colorName[color]}</div>
    <div className="lane" aria-label={colorName[color] + ', ' + Math.round(fraction * 100) + '%'}>
      <div className="lane-guides" />
      <div className="start-line" />
      <div className="finish-line" />
      <div className="goat-range">
        <div className={'runner ' + (room.phase === 'lobby' ? 'at-start' : '')} style={{ left: fraction * 100 + '%' }}>
          <Goat color={color} running={running} />
        </div>
      </div>
    </div>
  </div>
}

export function Track({ room, now, children }: { room: Room; now: number; children?: React.ReactNode }) {
  const signal = countdown(room, now)
  const winner = room.winner
  const outcome = winner === 'tie' ? 'Ничья!' : winner ? playerName(room, winner) : ''
  return <section className="track" aria-label="Зимняя трасса">
    <Garland />
    <div className="track-top">
      <div><span aria-hidden="true">❄</span> ЗИМНЯЯ ТРАССА</div>
      {(room.phase === 'countdown' || room.phase === 'racing') && <b className="race-timer">{Math.ceil(raceSeconds(room, now))} с</b>}
    </div>
    <div className="course">
      <div className="finish-arch" aria-hidden="true"><b>ФИНИШ</b></div>
      {colors.map(color => <Lane room={room} color={color} key={color} />)}
      {signal && <div className="countdown" key={signal} role="status">{signal}</div>}
      {room.phase === 'finished' && outcome && <div className={'winner ' + (winner ?? '')} role="status">
        <div className="confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, i) =>
          <i key={i} style={{ '--x': (i * 43 % 100) + '%', '--delay': (i % 6) * 90 + 'ms', '--confetti': ['#ffd468', '#8cd8ff', '#fc7492'][i % 3] } as React.CSSProperties} />)}</div>
        {winner && winner !== 'tie' && <Goat color={winner} running />}
        <div>{winner !== 'tie' && <small>ПОБЕДИТЕЛЬ</small>}<strong>{outcome}</strong></div>
      </div>}
    </div>
    {children}
  </section>
}
