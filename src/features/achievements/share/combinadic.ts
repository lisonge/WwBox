function combinations(n: number, k: number) {
  let count = 1n
  for (let i = 1; i <= k; i++) count = (count * BigInt(n - i + 1)) / BigInt(i)
  return count
}

// Lexicographic order, 0 before 1. At each position C(n-1,k) combinations
// start with 0. Update the remaining count in place instead of building Pascal's triangle.
export function rankSelection(bits: boolean[], k: number) {
  let n = bits.length
  let count = combinations(n, k)
  const width = rankWidth(count)
  let rank = 0n
  for (const selected of bits) {
    const zeros = (count * BigInt(n - k)) / BigInt(n)
    if (selected) {
      rank += zeros
      count -= zeros
      k--
    } else count = zeros
    n--
  }
  return { rank, width }
}

function rankWidth(count: bigint) {
  return count === 1n ? 0 : Math.ceil((count - 1n).toString(2).length / 6)
}

export function unrankSelection(n: number, k: number, rank: bigint, width: number) {
  let count = combinations(n, k)
  if (width !== rankWidth(count) || rank >= count) throw new Error('Invalid combination rank')
  const bits: boolean[] = []
  while (n > 0) {
    const zeros = (count * BigInt(n - k)) / BigInt(n)
    const selected = rank >= zeros
    bits.push(selected)
    if (selected) {
      rank -= zeros
      count -= zeros
      k--
    } else count = zeros
    n--
  }
  return bits
}
