// Input [n,m,state, xyz...]. Mixed floors append n+m floor indices (surface=0),
// then records [from level, to level, entrance xyz, exit xyz, traversal cost].
// Return [travel distance, (point index, teleport index or -1)...].
mod uncross;

type P = [f64; 3];
const NIL: usize = usize::MAX;
const INF: f64 = f64::INFINITY;
const EPS: f64 = 1e-6;
// Distance equivalent of interrupting a flight to open the map and load a beacon.
const TELEPORT_COST: f64 = 100.;
fn axis(a: f64, b: f64) -> f64 {
    (a - b)
        .abs()
        .min((a - 705.).abs() + (b + 695.).abs())
        .min((a + 705.).abs() + (b - 695.).abs())
}
fn dist(a: P, b: P, boundary: bool) -> f64 {
    let (mut x, mut y, z) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if boundary && a[0].abs().max(a[1].abs()).max(b[0].abs()).max(b[1].abs()) <= 705. {
        x = axis(a[0], b[0]);
        y = axis(a[1], b[1]);
    }
    let m = x.abs().max(y.abs()).max(z.abs());
    if m == 0. {
        return 0.;
    }
    let (x, y, z) = (x / m, y / m, z / m);
    let (a, b, c) = (x * x, y * y, z * z);
    let s = a + b;
    (s + (c - ((s - a) - b))).sqrt() * m
}
fn sq(a: P, b: P) -> f64 {
    let (x, y, z) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    x * x + y * y + z * z
}
#[derive(Clone, Copy)]
struct Node {
    l: usize,
    r: usize,
    parent: usize,
    active: bool,
    count: usize,
}
fn build(tree: &mut [Node], p: &[P], list: &mut [usize], parent: usize, axis: usize) -> usize {
    if list.is_empty() {
        return NIL;
    }
    list.sort_unstable_by(|&a, &b| p[a][axis].partial_cmp(&p[b][axis]).unwrap().then(a.cmp(&b)));
    let n = list.len();
    let (left, rest) = list.split_at_mut(n / 2);
    let i = rest[0];
    let d = (axis + 1) % 3;
    tree[i] = Node {
        l: build(tree, p, left, i, d),
        r: build(tree, p, &mut rest[1..], i, d),
        parent,
        active: true,
        count: n,
    };
    i
}
fn nearest(tree: &[Node], p: &[P], i: usize, a: P, d: usize, best: &mut (f64, usize)) {
    if i == NIL || tree[i].count == 0 {
        return;
    }
    let node = tree[i];
    let delta = a[d] - p[i][d];
    let (l, r) = if delta <= 0. {
        (node.l, node.r)
    } else {
        (node.r, node.l)
    };
    nearest(tree, p, l, a, (d + 1) % 3, best);
    if node.active {
        let b = (sq(a, p[i]), i);
        if b < *best {
            *best = b;
        }
    }
    if delta * delta <= best.0 {
        nearest(tree, p, r, a, (d + 1) % 3, best)
    }
}
struct Connector {
    levels: [usize; 2],
    ends: [P; 2],
    cost: f64,
}
struct Plan {
    levels: Vec<usize>,
    connectors: Vec<Connector>,
    n: usize,
    p: Vec<P>,
    boundary: bool,
    start: Vec<f64>,
    via: Vec<usize>,
    costs: Vec<f64>,
}
impl Plan {
    fn walk(&self, i: usize, j: usize) -> f64 {
        if self.levels.is_empty() || self.levels[i] == self.levels[j] {
            return dist(self.p[i], self.p[j], self.boundary);
        }
        self.crossing(i, j).0
    }
    fn crossing(&self, i: usize, j: usize) -> (f64, usize) {
        let mut best = (INF, NIL);
        for (k, c) in self.connectors.iter().enumerate() {
            let pair = [self.levels[i], self.levels[j]];
            let dir = if c.levels == pair {
                0
            } else if c.levels == [pair[1], pair[0]] {
                1
            } else {
                continue;
            };
            let cost = dist(self.p[i], c.ends[dir], false)
                + c.cost
                + dist(c.ends[1 - dir], self.p[j], false);
            if cost < best.0 {
                best = (cost, k)
            }
        }
        best
    }
    #[inline(always)]
    fn cost(&self, i: usize, j: usize) -> f64 {
        if j == NIL {
            return 0.;
        }
        if i == NIL {
            return self.start[j];
        }
        if !self.costs.is_empty() {
            return self.costs[i * self.n + j];
        }
        if self.p.len() == self.n {
            return self.walk(i, j);
        }
        self.walk(i, j).min(self.start[j] + TELEPORT_COST)
    }
    fn jumps(&self, i: usize, j: usize) -> bool {
        i == NIL || self.cost(i, j) < self.walk(i, j)
    }
    fn total(&self, order: &[usize]) -> f64 {
        let mut v = self.start[order[0]];
        for pair in order.windows(2) {
            v += self.cost(pair[0], pair[1]);
        }
        v
    }
    fn exact(&self) -> Vec<usize> {
        let n = self.n;
        let count = 1usize << n;
        let mut dp = vec![INF; count * n];
        let mut prev = vec![-1i16; count * n];
        for i in 0..n {
            dp[(1 << i) * n + i] = self.start[i]
        }
        for mask in 1..count {
            for last in 0..n {
                if mask & (1 << last) == 0 {
                    continue;
                }
                let base = dp[mask * n + last];
                for next in 0..n {
                    if mask & (1 << next) != 0 {
                        continue;
                    }
                    let at = (mask | (1 << next)) * n + next;
                    let c = base + self.cost(last, next);
                    if c < dp[at] {
                        dp[at] = c;
                        prev[at] = last as i16;
                    }
                }
            }
        }
        let mut mask = count - 1;
        let mut last = (0..n)
            .min_by(|&a, &b| dp[mask * n + a].partial_cmp(&dp[mask * n + b]).unwrap())
            .unwrap();
        if !dp[mask * n + last].is_finite() {
            return vec![];
        }
        let mut v = Vec::with_capacity(n);
        while mask > 0 {
            v.push(last);
            let x = prev[mask * n + last];
            mask ^= 1 << last;
            last = x as usize;
        }
        v.reverse();
        v
    }
    fn greedy(&self, s: usize, seen: &mut [bool]) -> Option<Vec<usize>> {
        let mut rem = vec![true; self.n];
        let mut v = Vec::with_capacity(self.n);
        let mut cur = s;
        for k in 0..self.n {
            let mut best = (INF, NIL);
            for (j, available) in rem.iter().enumerate() {
                if !available {
                    continue;
                }
                let c = if k == 0 && cur != NIL {
                    self.walk(cur, j)
                } else {
                    self.cost(cur, j)
                };
                if c < best.0 {
                    best = (c, j)
                }
            }
            cur = best.1;
            if cur == NIL {
                return None;
            }
            if k == 0 {
                if seen[cur] {
                    return None;
                }
                seen[cur] = true;
            }
            rem[cur] = false;
            v.push(cur);
        }
        Some(v)
    }
    fn spatial(&self, s: usize, ranked: &[usize]) -> Vec<usize> {
        let mut tree = vec![
            Node {
                l: NIL,
                r: NIL,
                parent: NIL,
                active: true,
                count: 1
            };
            self.n
        ];
        let root = build(
            &mut tree,
            &self.p,
            &mut (0..self.n).collect::<Vec<_>>(),
            NIL,
            0,
        );
        let mut v = Vec::with_capacity(self.n);
        let mut cursor = 0;
        let mut cur = s;
        for k in 0..self.n {
            let mut b = (INF, NIL);
            if cur != NIL {
                nearest(&tree, &self.p, root, self.p[cur], 0, &mut b)
            }
            cur = b.1;
            if k > 0 && self.p.len() > self.n {
                while !tree[ranked[cursor]].active {
                    cursor += 1
                }
                let j = ranked[cursor];
                if self.start[j] + TELEPORT_COST < b.0.sqrt() {
                    cur = j
                }
            } else if cur == NIL {
                cur = 0
            }
            v.push(cur);
            tree[cur].active = false;
            let mut i = cur;
            while i != NIL {
                tree[i].count -= 1;
                i = tree[i].parent;
            }
        }
        v
    }
    fn two_opt(&self, v: &mut [usize], passes: usize, window: usize) {
        let n = self.n;
        for _ in 0..passes {
            let mut changed = false;
            for l in 0..n - 1 {
                let mut reverse = 0.;
                for r in l + 1..n.min(l + window + 1) {
                    let (a, b, h) = (v[l], v[r], v[r - 1]);
                    reverse += self.cost(b, h) - self.cost(h, b);
                    let p = if l == 0 { NIL } else { v[l - 1] };
                    let q = if r + 1 == n { NIL } else { v[r + 1] };
                    let before = self.cost(p, a) + self.cost(b, q);
                    let after = self.cost(p, b) + self.cost(a, q) + reverse;
                    if after + EPS < before {
                        v[l..=r].reverse();
                        changed = true;
                        break;
                    }
                }
            }
            if !changed {
                break;
            }
        }
    }
    fn relocate(&self, v: &mut [usize], passes: usize, w: usize) {
        let n = self.n;
        for _ in 0..passes {
            let mut changed = false;
            for l in 0..n {
                let prev = if l == 0 { NIL } else { v[l - 1] };
                let first = v[l];
                let mut seg = 0;
                if self.jumps(prev, first) {
                    let mut end = l + 1;
                    while end < n && !self.jumps(v[end - 1], v[end]) {
                        end += 1
                    }
                    seg = end - l;
                }
                let mut best = (-EPS, 0, 0);
                for (i, len) in [1, 2, 3, seg].into_iter().enumerate() {
                    if (i == 3 && len <= 3) || l + len > n {
                        continue;
                    }
                    let last = v[l + len - 1];
                    let next = *v.get(l + len).unwrap_or(&NIL);
                    let remove =
                        self.cost(prev, next) - self.cost(prev, first) - self.cost(last, next);
                    let d = if seg == 1 && len == 1 { n } else { w };
                    for gap in l.saturating_sub(d)..=n.min(l + len + d) {
                        if gap >= l && gap <= l + len {
                            continue;
                        }
                        let p = if gap == 0 { NIL } else { v[gap - 1] };
                        let q = *v.get(gap).unwrap_or(&NIL);
                        let delta =
                            remove + self.cost(p, first) + self.cost(last, q) - self.cost(p, q);
                        if delta < best.0 {
                            best = (delta, len, gap)
                        }
                    }
                }
                let (_, len, gap) = best;
                if len > 0 {
                    if gap > l {
                        v[l..gap].rotate_left(len)
                    } else {
                        v[gap..l + len].rotate_right(len)
                    }
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
    }

    fn stitch(&self, v: Vec<usize>) -> Vec<usize> {
        let mut segments = vec![];
        let mut k = 0;
        for i in 1..self.n {
            if self.jumps(v[i - 1], v[i]) {
                segments.push(&v[k..i]);
                k = i
            }
        }
        segments.push(&v[k..]);
        let n = segments.len();
        let mut joins = vec![];
        for (i, a) in segments.iter().enumerate() {
            for (j, b) in segments.iter().enumerate() {
                if i == j {
                    continue;
                }
                let save = self.start[b[0]] + TELEPORT_COST - self.cost(*a.last().unwrap(), b[0]);
                if save > EPS {
                    joins.push((-save, i, j))
                }
            }
        }
        joins.sort_unstable_by(|a, b| a.partial_cmp(b).unwrap());
        let mut parents = (0..n).collect::<Vec<_>>();
        let mut inc = vec![false; n];
        let mut out = vec![NIL; n];
        fn root(p: &mut [usize], mut i: usize) -> usize {
            while p[i] != i {
                p[i] = p[p[i]];
                i = p[i]
            }
            i
        }
        for (_, i, j) in joins {
            if inc[j] || out[i] != NIL {
                continue;
            }
            let a = root(&mut parents, i);
            let b = root(&mut parents, j);
            if a == b {
                continue;
            }
            parents[b] = a;
            out[i] = j;
            inc[j] = true;
        }
        let mut result = Vec::with_capacity(self.n);
        for i in 0..n {
            if !inc[i] {
                let mut j = i;
                while j != NIL {
                    result.extend_from_slice(segments[j]);
                    j = out[j]
                }
            }
        }
        result
    }
    fn plan(&self) -> Vec<usize> {
        if self.n <= 15 {
            return self.exact();
        }
        let big = self.n > 256;
        let (passes, w) = if big { (2, 64) } else { (8, self.n) };
        let mut starts = (self.n..self.p.len()).collect::<Vec<_>>();
        let mut ranked = (0..self.n).collect::<Vec<_>>();
        if big {
            ranked.sort_by(|&a, &b| self.start[a].partial_cmp(&self.start[b]).unwrap());
            if starts.len() > 8 {
                starts.clear();
                for &j in &ranked {
                    let s = self.via[j];
                    if !starts.contains(&s) {
                        starts.push(s);
                        if starts.len() == 8 {
                            break;
                        }
                    }
                }
            }
        }
        if starts.len() == 0 {
            starts.push(NIL)
        }
        let mut seen = vec![false; self.n];
        let mut best = INF;
        let mut order = vec![];
        for s in starts {
            let mut seed = if big && !self.boundary && self.levels.is_empty() {
                let v = self.spatial(s, &ranked);
                if seen[v[0]] {
                    continue;
                }
                seen[v[0]] = true;
                v
            } else {
                match self.greedy(s, &mut seen) {
                    Some(x) => x,
                    None => continue,
                }
            };
            self.two_opt(&mut seed, passes, w);
            let c = self.total(&seed);
            if c < best {
                best = c;
                order = seed
            }
        }
        if order.is_empty() {
            return order;
        }
        if big {
            order = self.stitch(order)
        }
        self.relocate(&mut order, passes, w);
        self.two_opt(&mut order, passes, w);
        if big {
            self.stitch(order)
        } else {
            order
        }
    }
}
pub fn solve(data: &[f64]) -> Vec<f64> {
    let n = data[0] as usize;
    let m = data[1] as usize;
    let end = 3 + 3 * (n + m);
    let mut levels = vec![];
    let mut connectors = vec![];
    if data.len() > end {
        levels = data[end..end + n + m].iter().map(|&x| x as usize).collect();
        for raw in data[end + n + m..].chunks_exact(9) {
            connectors.push(Connector {
                levels: [raw[0] as usize, raw[1] as usize],
                ends: [[raw[2], raw[3], raw[4]], [raw[5], raw[6], raw[7]]],
                cost: raw[8],
            })
        }
    }
    let mut ctx = Plan {
        levels,
        connectors,
        n,
        p: data[3..end]
            .chunks_exact(3)
            .map(|s| [s[0], s[1], s[2]])
            .collect(),
        boundary: data[2] == 912.,
        start: vec![if m == 0 { 0. } else { INF }; n],
        via: vec![NIL; n],
        costs: vec![],
    };
    for i in 0..n {
        for j in n..n + m {
            let c = ctx.walk(j, i);
            if c < ctx.start[i] {
                ctx.start[i] = c;
                ctx.via[i] = j
            }
        }
    }
    if n <= 512 {
        let mut costs = Vec::with_capacity(n * n);
        for i in 0..n {
            for j in 0..n {
                costs.push(ctx.cost(i, j))
            }
        }
        ctx.costs = costs;
    }
    let v = ctx.plan();
    if v.is_empty() || !ctx.total(&v).is_finite() {
        return vec![INF];
    }
    // Keep the actual arrivals fixed when reconnecting intersecting flights.
    let mut paths = Vec::new();
    let mut last = NIL;
    for i in v {
        if ctx.jumps(last, i) {
            paths.push(vec![ctx.via[i]]);
        }
        paths.last_mut().unwrap().push(i);
        last = i;
    }
    ctx.uncross(&mut paths);
    let mut out = Vec::with_capacity(2 * n + 1);
    let mut crossings = Vec::new();
    out.push(0.);
    for edge in paths.iter().flat_map(|path| path.windows(2)) {
        let (from, i) = (edge[0], edge[1]);
        out.push(i as f64);
        if from != NIL {
            out[0] += ctx.walk(from, i);
        }
        if !ctx.levels.is_empty() {
            let k = if from != NIL && ctx.levels[from] != ctx.levels[i] {
                ctx.crossing(from, i).1
            } else {
                NIL
            };
            crossings.push(if k == NIL { -1. } else { k as f64 });
        }
        out.push(if from != NIL && from >= n {
            (from - n) as f64
        } else {
            -1.
        });
    }
    out.extend(crossings);
    out
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::cell::RefCell;
    // The worker fills this buffer and copies the result before the next request.
    thread_local! { static BUFFER: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) }; }

    #[no_mangle]
    pub extern "C" fn reserve(len: usize) -> *mut f64 {
        BUFFER.with_borrow_mut(|buf| {
            buf.resize(len, 0.);
            buf.as_mut_ptr()
        })
    }

    #[no_mangle]
    pub extern "C" fn plan() -> usize {
        BUFFER.with_borrow_mut(|buf| {
            let result = super::solve(buf);
            buf[..result.len()].copy_from_slice(&result);
            result.len()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn floor_edges_require_a_passage_and_use_the_closest_in_either_direction() {
        let mut data = vec![2., 0., 8., 0., 0., 0., 10., 0., 10., 1., 2.];
        assert_eq!(solve(&data), vec![INF]);
        data.extend([
            1., 2., 0., 0., 0., 10., 0., 10., 20., 2., 1., 8., 0., 10., 1., 0., 0., 4.,
        ]);
        let result = solve(&data);
        assert_eq!(result[0], 7.);
        assert_eq!(result[6], 1.);
        data.swap(9, 10);
        assert!((solve(&data)[0] - (4. + 164_f64.sqrt() + 181_f64.sqrt())).abs() < EPS);
    }
    #[test]
    fn teleport_must_save_more_than_100_meters_after_landing() {
        for height in [99., 102., 103.] {
            let mut input = vec![2., 2., 8.];
            input.extend([0., 0., 1., 0., 0., height]);
            input.extend([0., 0., 0., 0., 0., height + 1.]);
            let r = solve(&input);
            assert_eq!(r[1], r[2]);
            if height <= 102. {
                assert_eq!(r[0], height);
                assert_eq!(r[4], -1.);
            } else {
                assert_eq!(r[0], 2.);
                assert_eq!(r[3], r[4]);
            }
        }
    }
    #[test]
    fn directed_boundary() {
        assert_eq!(axis(705., -695.), 0.);
        assert_eq!(axis(-695., 705.), 20.);
    }
    #[test]
    fn covers_each_target_once() {
        for n in [1, 15, 16, 256, 257, 513] {
            let mut input = vec![n as f64, 0., 8.];
            for i in 0..n {
                input.extend([i as f64, 0., 0.]);
            }
            let out = solve(&input);
            assert_eq!(out[0], (n - 1) as f64);
            let mut order = out[1..]
                .chunks_exact(2)
                .map(|p| p[0] as usize)
                .collect::<Vec<_>>();
            order.sort_unstable();
            assert_eq!(order, (0..n).collect::<Vec<_>>());
        }
    }
}
