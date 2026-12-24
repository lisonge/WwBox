import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import type { CSSProperties } from 'react'
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import './HomeButterflies.css'

const butterflyB1 = imageLinks['butterfly-b1.png']
const butterflyC1 = imageLinks['butterfly-c1.png']
const butterflyBig = imageLinks['butterfly-big.png']

// Original game textures: github.com/555me/Wuthering-Waves-GameAssets, Heihaian UI folders.
const butterflies = [
  {
    src: butterflyC1,
    className:
      'right-24 bottom-3 w-[26px] -rotate-10 opacity-85 narrow:right-[54px] narrow:bottom-2 narrow:w-5',
  },
  {
    src: butterflyBig,
    className:
      'right-2 bottom-3 w-[52px] -rotate-12 -scale-x-100 opacity-100 narrow:right-0 narrow:bottom-1.5 narrow:w-7',
  },
  {
    src: butterflyB1,
    className:
      'right-2 bottom-[84px] w-6 rotate-12 -scale-x-100 opacity-80 narrow:right-0 narrow:bottom-16 narrow:w-4',
  },
]

type ButterflyMotion = {
  duration: number
  delay: number
  drift: number
  lift: number
  sway: number
}

const butterflyMotion: Partial<Record<string, ButterflyMotion>> = {
  [butterflyC1]: { duration: 10.8, delay: -4.5, drift: 0.45, lift: 1.5, sway: -1.2 },
  [butterflyBig]: { duration: 9.6, delay: -2.3, drift: 1.1, lift: 2.4, sway: 1.4 },
  [butterflyB1]: { duration: 10.3, delay: -6.4, drift: -0.6, lift: 1.7, sway: -1.1 },
}

export function HomeButterflies() {
  const imageUrl = useImageUrl()
  return (
    <div
      className="home-butterflies pointer-events-none fixed inset-0 z-20 max-sm:bottom-16 overflow-hidden select-none narrow:[--butterfly-motion-scale:0.6]"
      data-placement="corner"
    >
      {butterflies.map(({ src, className }) => {
        const motion = butterflyMotion[src]
        return (
          <img
            key={src}
            src={imageUrl(src)}
            alt=""
            draggable={false}
            data-floating={!!motion}
            className={`home-butterfly absolute h-auto max-w-none ${className}`}
            style={
              motion
                ? ({
                    '--butterfly-duration': `${motion.duration}s`,
                    '--butterfly-delay': `${motion.delay}s`,
                    '--butterfly-drift': `${motion.drift}px`,
                    '--butterfly-lift': `${motion.lift}px`,
                    '--butterfly-sway': `${motion.sway}deg`,
                  } as CSSProperties)
                : undefined
            }
          />
        )
      })}
    </div>
  )
}
