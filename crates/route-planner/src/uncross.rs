use super::{dist, Plan, NIL, P};

const MAX_DETOUR: f64 = 20.;

#[derive(Clone, Copy)]
struct Edge {
    path: usize,
    at: usize,
    from: usize,
    to: usize,
    left: f64,
    right: f64,
}

// Only a strict crossing of the map projections counts. Shared beacons and
// consecutive legs touching at a target are not intersections.
fn intersects(a: P, b: P, c: P, d: P) -> bool {
    fn side(a: P, b: P, p: P) -> f64 {
        (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    }
    side(a, b, c) * side(a, b, d) < 0. && side(c, d, a) * side(c, d, b) < 0.
}

impl Plan {
    // Each path is [arrival or NIL, target, ...]. Only replace straight
    // flights. Passage and wrap edges have separate entry and exit points.
    pub(super) fn uncross(&self, paths: &mut [Vec<usize>]) {
        let mut edges = Vec::with_capacity(self.n);
        loop {
            edges.clear();
            for (path, points) in paths.iter().enumerate() {
                for (at, pair) in points.windows(2).enumerate() {
                    let (i, j) = (pair[0], pair[1]);
                    if i == NIL || !self.straight(i, j) {
                        continue;
                    }
                    edges.push(Edge {
                        path,
                        at,
                        from: i,
                        to: j,
                        left: self.p[i][0].min(self.p[j][0]),
                        right: self.p[i][0].max(self.p[j][0]),
                    });
                }
            }
            edges.sort_unstable_by(|a, b| a.left.total_cmp(&b.left));
            let mut best = None;
            let mut limit = MAX_DETOUR;
            for (index, &first) in edges.iter().enumerate() {
                for &second in &edges[index + 1..] {
                    if second.left > first.right {
                        break;
                    }
                    if !self.crosses(first.from, first.to, second) {
                        continue;
                    }
                    let (x, y) = if (first.path, first.at) < (second.path, second.at) {
                        (first, second)
                    } else {
                        (second, first)
                    };
                    let replacement = if x.path == y.path {
                        // Reversal must not reverse a passage or a directed wrap.
                        if paths[x.path][x.at + 1..=y.at]
                            .windows(2)
                            .any(|w| !self.straight(w[0], w[1]) || !self.straight(w[1], w[0]))
                        {
                            continue;
                        }
                        [(x.from, y.from), (x.to, y.to)]
                    } else {
                        [(x.from, y.to), (y.from, x.to)]
                    };
                    if replacement.iter().any(|&(i, j)| !self.straight(i, j)) {
                        continue;
                    }
                    let delta = replacement
                        .iter()
                        .map(|&(i, j)| self.walk(i, j))
                        .sum::<f64>()
                        - self.walk(x.from, x.to)
                        - self.walk(y.from, y.to);
                    if delta > limit {
                        continue;
                    }
                    // The two replacement edges are disjoint. Reject any new
                    // crossing with the rest, so every edit strictly reduces the count.
                    if replacement
                        .iter()
                        .any(|&(i, j)| edges.iter().any(|&e| self.crosses(i, j, e)))
                    {
                        continue;
                    }
                    limit = delta;
                    best = Some((x, y));
                }
            }
            let Some((x, y)) = best else { break };
            if x.path == y.path {
                paths[x.path][x.at + 1..=y.at].reverse();
            } else {
                let mut tail = paths[x.path].split_off(x.at + 1);
                let mut other = paths[y.path].split_off(y.at + 1);
                paths[x.path].append(&mut other);
                paths[y.path].append(&mut tail);
            }
        }
    }

    fn crosses(&self, i: usize, j: usize, edge: Edge) -> bool {
        (self.levels.is_empty() || self.levels[i] == self.levels[edge.from])
            && intersects(self.p[i], self.p[j], self.p[edge.from], self.p[edge.to])
    }

    fn straight(&self, i: usize, j: usize) -> bool {
        (self.levels.is_empty() || self.levels[i] == self.levels[j])
            && (!self.boundary || self.walk(i, j) == dist(self.p[i], self.p[j], false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bow_tie(height: f64) -> Plan {
        Plan {
            p: vec![
                [0., 0., 0.],
                [10., 10., 0.],
                [10., 0., height],
                [0., 10., height],
            ],
            n: 4,
            levels: vec![],
            connectors: vec![],
            boundary: false,
            start: vec![],
            via: vec![],
            costs: vec![],
        }
    }

    #[test]
    fn reverse_inside_a_flight_only_within_the_detour_budget() {
        let mut paths = [vec![NIL, 0, 1, 2, 3]];
        bow_tie(25.).uncross(&mut paths);
        assert_eq!(paths[0], [NIL, 0, 1, 2, 3]);
        bow_tie(15.).uncross(&mut paths);
        assert_eq!(paths[0], [NIL, 0, 2, 1, 3]);
    }

    #[test]
    fn exchange_tails_without_changing_arrivals_or_crossing_floors() {
        let mut ctx = bow_tie(0.);
        ctx.levels = vec![1, 1, 2, 2];
        let mut paths = [vec![0, 1], vec![2, 3]];
        ctx.uncross(&mut paths);
        assert_eq!(paths, [vec![0, 1], vec![2, 3]]);
        ctx.levels.clear();
        ctx.uncross(&mut paths);
        assert_eq!(paths, [vec![0, 3], vec![2, 1]]);
    }
}
