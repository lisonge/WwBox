import { useLayoutEffect, useRef } from 'react'
import { encode } from 'uqr'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

function QrCode({ url }: { url: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current!
    const { data } = encode(url, { ecc: 'M', border: 4 })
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
  }, [url])
  return (
    <canvas
      ref={ref}
      className="aspect-square w-[216px] max-w-full self-center rounded-lg border border-(--color-border) [image-rendering:pixelated] max-sm:order-last max-sm:w-[170px]"
    />
  )
}

function ShareLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="min-w-0 text-(--color-accent) underline underline-offset-2 hover:text-(--color-accent-hover) wrap-anywhere select-text"
    >
      {url}
    </a>
  )
}

export function ShareLinkDialog({
  url,
  heading,
  copyLabel,
  name,
  close,
  copy,
}: {
  url: string | null
  heading: string
  copyLabel: string
  name: string
  close: () => void
  copy: (url: string) => void
}) {
  return (
    <WDialog
      open={!!url}
      onOpenChange={close}
      heading={heading}
      closeOnBackdrop
      data-testid={name + '-share-dialog'}
      className="w-[420px]"
    >
      {url && (
        <>
          <WScrollArea className="min-h-0 overflow-auto">
            <div className="flex flex-col gap-3 p-5">
              <QrCode url={url} />
              <div className="rounded-lg bg-(--color-surface-soft) p-3 font-mono text-xs leading-relaxed">
                <ShareLink url={url} />
              </div>
            </div>
          </WScrollArea>
          <div className="shrink-0 border-t border-(--color-border) px-5 py-4">
            <WButton
              className="inline-flex w-full min-h-10 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-3 text-sm font-medium text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover)"
              data-testid={'copy-' + name + '-link'}
              onClick={() => copy(url)}
            >
              <WSvg name="copy" size={16} />
              {copyLabel}
            </WButton>
          </div>
        </>
      )}
    </WDialog>
  )
}
