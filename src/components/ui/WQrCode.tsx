import { useLayoutEffect, useRef } from 'react'
import { encode } from 'uqr'

export type WQrCodeProps = {
  value: string
  className?: string
}

export function WQrCode({ value, className = '' }: WQrCodeProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current!
    const { data } = encode(value, { ecc: 'M', border: 4 })
    canvas.width = canvas.height = data.length
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, data.length, data.length)
    ctx.fillStyle = 'black'
    data.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) ctx.fillRect(x, y, 1, 1)
      }),
    )
  }, [value])
  return (
    <canvas
      ref={ref}
      className={`aspect-square max-w-full rounded-lg border border-(--color-border) [image-rendering:pixelated] ${className}`}
    />
  )
}
