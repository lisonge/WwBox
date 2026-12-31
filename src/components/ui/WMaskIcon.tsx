export type WMaskIconProps = {
  src: string
  size: number
  className?: string
}

export function WMaskIcon({ src, size, className = '' }: WMaskIconProps) {
  return (
    <span
      className={`w-mask-icon inline-block shrink-0 bg-current [mask-size:contain] [mask-position:center] [mask-repeat:no-repeat] ${className}`}
      style={{ width: size, height: size, maskImage: `url("${src}")` }}
    />
  )
}
