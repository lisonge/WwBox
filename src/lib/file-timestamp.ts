export function fileTimestamp(date: Date) {
  return date.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-') + 'Z'
}
