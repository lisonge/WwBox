import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { encode } from 'uqr'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { primary } from './controls.tsx'

function MapQrCode({ url }: { url: string }) {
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

function MapLink({ url }: { url: string }) {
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

export function MapShareDialog() {
  const { t } = useTranslation()
  const url = useExplorer((s) => s.sharedMapUrl)
  const close = useExplorer((s) => s.closeShare)
  const copy = useExplorer((s) => s.copyMapLink)
  return (
    <WDialog
      open={!!url}
      onOpenChange={close}
      heading={t('echoMap.share')}
      closeOnBackdrop
      data-testid="map-share-dialog"
      className="w-[420px]"
    >
      {url && (
        <>
          <WScrollArea className="min-h-0 overflow-auto">
            <div className="flex flex-col gap-3 p-5">
              <MapQrCode url={url} />
              <div className="rounded-lg bg-(--color-surface-soft) p-3 font-mono text-xs leading-relaxed">
                <MapLink url={url} />
              </div>
            </div>
          </WScrollArea>
          <div className="shrink-0 border-t border-(--color-border) px-5 py-4">
            <WButton
              className={primary + ' w-full'}
              data-testid="copy-map-link"
              onClick={() => copy(url)}
            >
              <WSvg name="copy" size={16} />
              {t('echoMap.copyLink')}
            </WButton>
          </div>
        </>
      )}
    </WDialog>
  )
}
