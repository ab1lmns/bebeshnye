import { useEffect, useRef } from 'react'
import type { Color } from './race'

const width = 176
const height = 132
const gallop = [1, 2, 3, 4, 5]
const images = new Map<Color, HTMLImageElement>()

function atlasFor(color: Color) {
  const cached = images.get(color)
  if (cached) return cached
  const image = new Image()
  image.src = import.meta.env.BASE_URL + 'goat-' + color + '.webp'
  images.set(color, image)
  return image
}

function oval(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string | CanvasGradient) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
}

function powder(ctx: CanvasRenderingContext2D, stride: number, speed: number, foreground: boolean) {
  if (speed < .045) return
  const phase = foreground ? .4 : 0
  for (let i = 0; i < 15; i++) {
    const age = (stride * .40 + i / 15 + phase) % 1
    const x = 87 - age * (31 + (i * 13 % 58))
    const y = 122 - Math.sin(age * Math.PI) * (5 + (i * 7 % 25)) * speed + (i % 4)
    const size = (foreground ? 1.05 : 1.8) + (i % 4) * .53
    const opacity = (1 - age) * speed * (foreground ? .86 : .50)
    oval(ctx, x, y, size * (1 + age * .65), size * .66, `rgba(249, 255, 255, ${opacity})`)
  }
}

export function Goat({ color, speed = 0, celebrating = false }: { color: Color; speed?: number; celebrating?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const motion = useRef({ speed, celebrating })
  useEffect(() => { motion.current = { speed, celebrating } }, [speed, celebrating])

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const atlas = atlasFor(color)
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    let pending = 0
    let previous = 0
    let stride = 0
    let velocity = 0
    let cheerAt = 0
    let paintedStill = false

    const draw = (now: number) => {
      pending = requestAnimationFrame(draw)
      const reduced = reducedMotion.matches
      if ((reduced && paintedStill) || !atlas.naturalWidth || (previous && now - previous < 25)) return
      paintedStill = reduced
      const elapsed = previous ? Math.min(45, now - previous) : 16
      previous = now
      velocity += ((reduced ? 0 : motion.current.speed) - velocity) * (1 - Math.exp(-elapsed / 85))
      const running = !reduced && velocity > .045
      if (running) stride += elapsed * (.006 + velocity * .010)
      else stride = 0

      if (!motion.current.celebrating || reduced) cheerAt = 0
      else if (!cheerAt) cheerAt = now
      const cheerAge = now - cheerAt
      const cheer = cheerAt && cheerAge < 1700 ? Math.abs(Math.sin(cheerAge / 172)) * (1 - cheerAge / 2000) : 0
      const index = running ? gallop[Math.floor(stride) % gallop.length] : cheer > .25 ? 1 : 0
      const lift = running ? Math.max(0, Math.sin(stride * Math.PI * .4)) * 3 * velocity : cheer * 10
      const breathe = running || reduced ? 0 : Math.sin(now / 430) * .65

      ctx.setTransform(2, 0, 0, 2, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.imageSmoothingQuality = 'high'
      const shadowX = 90
      const shadowY = 123
      const radius = 47 - lift * 1.4
      const shadow = ctx.createRadialGradient(shadowX, shadowY, 1, shadowX, shadowY, radius)
      shadow.addColorStop(0, 'rgba(15, 45, 58, .48)')
      shadow.addColorStop(1, 'rgba(15, 45, 58, 0)')
      ctx.save()
      ctx.translate(shadowX, shadowY)
      ctx.scale(1, .18)
      ctx.translate(-shadowX, -shadowY)
      oval(ctx, shadowX, shadowY, radius, radius, shadow)
      ctx.restore()

      if (!reduced) powder(ctx, stride, velocity, false)
      ctx.drawImage(
        atlas, (index % 3) * width * 2, Math.floor(index / 3) * height * 2, width * 2, height * 2,
        0, breathe - lift, width, height,
      )
      if (!reduced) powder(ctx, stride, velocity, true)
    }
    pending = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(pending)
  }, [color])

  return <canvas ref={canvas} width={width * 2} height={height * 2} className="goat" aria-hidden="true" />
}
