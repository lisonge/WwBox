import url from '#root/crates/route-planner/target/wasm32-unknown-unknown/release/route_planner.wasm?url'

interface Planner {
  memory: WebAssembly.Memory
  reserve: (len: number) => number
  plan: () => number
}
async function load() {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Failed to load route planner')
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer())
  return instance.exports as unknown as Planner
}
const ready = load()
self.onmessage = async ({ data }: MessageEvent<Float64Array>) => {
  try {
    const core = await ready
    const ptr = core.reserve(data.length)
    new Float64Array(core.memory.buffer, ptr, data.length).set(data)
    const size = core.plan()
    const result = new Float64Array(core.memory.buffer, ptr, size).slice()
    self.postMessage(result, { transfer: [result.buffer] })
  } catch {
    self.postMessage(null)
  }
}
