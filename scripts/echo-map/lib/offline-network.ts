// The local pipeline verifies that no stage requests a network resource.
globalThis.fetch = async () => {
  throw Error('Network request attempted during local map generation')
}
