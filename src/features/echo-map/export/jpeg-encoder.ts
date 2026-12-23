const JPEG_QUALITY = 0.85

export function encodeJpeg(canvas: Pick<HTMLCanvasElement, 'toBlob'>): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.type !== 'image/jpeg') reject(new Error('JPG Image encoding failed'))
        else resolve(blob)
      },
      'image/jpeg',
      JPEG_QUALITY,
    )
  })
}
