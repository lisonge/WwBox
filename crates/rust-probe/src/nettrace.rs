//! Windows x64 NetTrace v4/v5 subset. Format references are in README.md.
use anyhow::{Result, bail, ensure};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    io::Read,
};

mod map;
pub use map::{MapTargets, MapUiTargets};

pub struct Input<R> {
    inner: R,
    pub pos: usize,
}
impl<R: Read> Input<R> {
    pub fn new(inner: R) -> Self {
        Self { inner, pos: 0 }
    }
    pub fn bytes(&mut self, n: usize) -> Result<Vec<u8>> {
        ensure!(n <= 64 * 1024 * 1024, "oversized trace block: {n}");
        let mut b = vec![0; n];
        self.inner.read_exact(&mut b)?;
        self.pos += n;
        Ok(b)
    }
    pub fn u8(&mut self) -> Result<u8> {
        Ok(self.bytes(1)?[0])
    }
    pub fn u16(&mut self) -> Result<u16> {
        Ok(u16::from_le_bytes(self.bytes(2)?.try_into().unwrap()))
    }
    pub fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.bytes(4)?.try_into().unwrap()))
    }
    pub fn u64(&mut self) -> Result<u64> {
        Ok(u64::from_le_bytes(self.bytes(8)?.try_into().unwrap()))
    }
    fn var(&mut self) -> Result<u64> {
        let mut v = 0;
        for shift in (0..70).step_by(7) {
            let b = self.u8()?;
            ensure!(shift != 63 || b <= 1, "varint overflow");
            v |= u64::from(b & 127) << shift;
            if b < 128 {
                return Ok(v);
            }
        }
        bail!("invalid varint")
    }
    pub fn utf16(&mut self) -> Result<String> {
        let mut chars = Vec::new();
        loop {
            let c = self.u16()?;
            if c == 0 {
                break;
            }
            chars.push(c);
        }
        Ok(String::from_utf16(&chars)?)
    }
    fn string(&mut self) -> Result<String> {
        let n = self.u32()? as usize;
        Ok(String::from_utf8(self.bytes(n)?)?)
    }
    fn tag(&mut self, t: u8) -> Result<()> {
        let actual = self.u8()?;
        ensure!(
            actual == t,
            "tag {actual}, expected {t}, offset {}",
            self.pos - 1
        );
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Object {
    pub address: u64,
    pub type_id: u64,
    pub size: u64,
    pub type_name: String,
}
#[derive(Default, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Heap {
    pub format_version: u32,
    pub pid: u32,
    pub complete: bool,
    pub node_count: usize,
    pub type_count: usize,
    pub objects: Vec<Object>,
    pub events: BTreeMap<u32, usize>,
    #[serde(skip)]
    types: HashMap<u64, String>,
    #[serde(skip)]
    nodes: Vec<(u64, u64, u64)>,
    #[serde(skip)]
    gc: Option<u32>,
    #[serde(skip)]
    node_index: u32,
    #[serde(skip)]
    links: Option<map::Links>,
}
#[derive(Clone)]
struct Metadata {
    provider: String,
    id: u32,
    version: u32,
}

impl Heap {
    pub(crate) fn quest_model(&self) -> Result<u64> {
        let mut models = self
            .nodes
            .iter()
            .filter(|n| self.types.get(&n.2).is_some_and(|s| s == "QuestNewModel"));
        let addr = models
            .next()
            .ok_or_else(|| anyhow::anyhow!("missing QuestNewModel"))?
            .0;
        ensure!(models.next().is_none(), "multiple QuestNewModels");
        Ok(addr)
    }
    fn event(&mut self, meta: &Metadata, payload: &[u8]) -> Result<bool> {
        if meta.provider != "Microsoft-Windows-DotNETRuntime" {
            return Ok(false);
        }
        *self.events.entry(meta.id).or_default() += 1;
        let mut p = Input::new(payload);
        match meta.id {
            1 => {
                let count = p.u32()?;
                let depth = p.u32()?;
                p.u32()?;
                let kind = p.u32()?;
                if self.gc.is_none() && depth == 2 && kind != 1 {
                    self.gc = Some(count);
                }
            }
            2 => {
                if self.gc == Some(p.u32()?) {
                    self.complete = true;
                    return Ok(true);
                }
            }
            15 => {
                ensure!(
                    meta.version == 0,
                    "unsupported BulkType version {}",
                    meta.version
                );
                let count = p.u32()?;
                p.u16()?;
                for _ in 0..count {
                    let id = p.u64()?;
                    p.bytes(17)?;
                    let name = p.utf16()?;
                    let parameters = p.u32()? as usize;
                    p.bytes(parameters * 8)?;
                    self.types.insert(id, name);
                }
                ensure!(p.pos == payload.len(), "BulkType payload length mismatch");
            }
            18 if self.gc.is_some() && !self.complete => {
                ensure!(
                    meta.version == 0,
                    "unsupported BulkNode version {}",
                    meta.version
                );
                let index = p.u32()?;
                ensure!(
                    index == self.node_index,
                    "missing/reordered node block: {index}, expected {}",
                    self.node_index
                );
                self.node_index += 1;
                let count = p.u32()?;
                p.u16()?;
                for _ in 0..count {
                    let address = p.u64()?;
                    let size = p.u64()?;
                    let ty = p.u64()?;
                    let count = p.u64()?;
                    if let Some(links) = &mut self.links {
                        links.node(count)?;
                    }
                    self.nodes.push((address, size, ty));
                }
                ensure!(p.pos == payload.len(), "BulkNode payload length mismatch");
            }
            19 if self.gc.is_some() && !self.complete => {
                if let Some(links) = &mut self.links {
                    ensure!(
                        meta.version == 0,
                        "unsupported BulkEdge version {}",
                        meta.version
                    );
                    links.edges(payload)?;
                }
            }
            _ => {}
        }
        Ok(false)
    }
    fn finish(&mut self, model: &str) -> Result<()> {
        self.node_count = self.nodes.len();
        self.type_count = self.types.len();
        for &(address, size, type_id) in &self.nodes {
            if let Some(name) = self.types.get(&type_id)
                && name == model
            {
                self.objects.push(Object {
                    address,
                    size,
                    type_id,
                    type_name: name.clone(),
                });
            }
        }
        self.objects.sort_by_key(|o| o.address);
        Ok(())
    }
}

pub(crate) const ACHIEVEMENTS: &str = "AchievementModel";
pub(crate) const WORLD_MAP: &str = "CSharpScript.Game.Module.WorldMap.WorldMapModel";

#[derive(Clone, Copy)]
pub(crate) enum Target {
    Achievements,
    WorldMap,
    MapUi,
}
impl Target {
    pub(crate) fn model(self) -> &'static str {
        match self {
            Self::Achievements => ACHIEVEMENTS,
            Self::WorldMap | Self::MapUi => WORLD_MAP,
        }
    }
}

pub fn parse<R: Read>(reader: R, on_complete: impl FnMut()) -> Result<Heap> {
    parse_model(reader, Target::Achievements, on_complete)
}

/// A saved trace records object metadata, not the value of MapScale.
pub fn check_world_map(reader: impl Read) -> Result<()> {
    let heap = parse_model(reader, Target::WorldMap, || {})?;
    validate_world_map(&heap)
}

/// Resolve the world-map UI, if present, in an offline diagnostic snapshot.
pub fn map_targets(reader: impl Read) -> Result<MapTargets> {
    let heap = parse_model(reader, Target::MapUi, || {})?;
    validate_world_map(&heap)?;
    heap.into_map_targets()
}

fn validate_world_map(heap: &Heap) -> Result<()> {
    ensure!(heap.complete, "Incomplete trace");
    ensure!(
        heap.objects.len() == 1,
        "Expected one WorldMapModel, found {}",
        heap.objects.len()
    );
    Ok(())
}

/// Calls on_complete when the matching full GC ends; the caller must stop the
/// session on a second pipe and continue draining this stream through its end.
pub(crate) fn parse_model<R: Read>(
    reader: R,
    target: Target,
    mut on_complete: impl FnMut(),
) -> Result<Heap> {
    let mut r = Input::new(reader);
    ensure!(r.bytes(8)? == b"Nettrace", "not a NetTrace v4/v5 stream");
    ensure!(
        r.string()? == "!FastSerialization.1",
        "unsupported NetTrace serialization"
    );
    let mut heap = Heap {
        links: matches!(target, Target::MapUi).then(map::Links::default),
        ..Heap::default()
    };
    let mut metadata = HashMap::<u32, Metadata>::new();
    loop {
        let tag = r.u8()?;
        if tag == 1 {
            break;
        }
        ensure!(tag == 5, "expected object at {}", r.pos - 1);
        r.tag(5)?;
        r.tag(1)?;
        let version = r.u32()?;
        let minimum = r.u32()?;
        let name = r.string()?;
        r.tag(6)?;
        if name == "Trace" {
            ensure!(
                (4..=5).contains(&version) && minimum <= 5,
                "unsupported trace version {version}/{minimum}"
            );
            heap.format_version = version;
            r.bytes(32)?;
            ensure!(r.u32()? == 8, "only x64 traces supported");
            heap.pid = r.u32()?;
            r.bytes(8)?;
        } else {
            ensure!(heap.format_version != 0, "missing Trace object");
            ensure!(
                version == 2 && minimum <= 2,
                "unsupported {name} block version {version}"
            );
            let size = r.u32()? as usize;
            r.bytes((4 - r.pos % 4) % 4)?;
            let bytes = r.bytes(size)?;
            if name == "EventBlock" || name == "MetadataBlock" {
                let mut b = Input::new(bytes.as_slice());
                let header = b.u16()? as usize;
                let flags = b.u16()?;
                ensure!(header >= 20 && header <= size, "invalid event block header");
                b.bytes(header - 4)?;
                let mut mid = 0u32;
                let mut payload_size = 0usize;
                while b.pos < size {
                    let mut end = None;
                    if flags & 1 != 0 {
                        let f = b.u8()?;
                        if f & 1 != 0 {
                            mid = u32::try_from(b.var()?)?;
                        }
                        if f & 2 != 0 {
                            b.var()?;
                            b.var()?;
                            b.var()?;
                        }
                        if f & 4 != 0 {
                            b.var()?;
                        }
                        if f & 8 != 0 {
                            b.var()?;
                        }
                        b.var()?;
                        if f & 16 != 0 {
                            b.bytes(16)?;
                        }
                        if f & 32 != 0 {
                            b.bytes(16)?;
                        }
                        if f & 128 != 0 {
                            payload_size = usize::try_from(b.var()?)?;
                        }
                    } else {
                        let length = b.u32()? as usize;
                        end = Some(b.pos + length);
                        mid = b.u32()? & 0x7fff_ffff;
                        b.bytes(68)?;
                        payload_size = b.u32()? as usize;
                    }
                    let payload = b.bytes(payload_size)?;
                    if name == "MetadataBlock" {
                        let mut p = Input::new(payload.as_slice());
                        let id = p.u32()?;
                        let provider = p.utf16()?;
                        let event_id = p.u32()?;
                        p.utf16()?;
                        p.u64()?;
                        let event_version = p.u32()?;
                        metadata.insert(
                            id,
                            Metadata {
                                provider,
                                id: event_id,
                                version: event_version,
                            },
                        );
                    } else {
                        let m = metadata
                            .get(&mid)
                            .ok_or_else(|| anyhow::anyhow!("unknown metadata {mid}"))?;
                        if heap.event(m, &payload)? {
                            on_complete();
                        }
                    }
                    if let Some(end) = end {
                        ensure!(end >= b.pos, "invalid event size");
                        b.bytes(end - b.pos)?;
                    }
                }
                ensure!(b.pos == size, "event block overflow");
            } else {
                ensure!(
                    name == "StackBlock" || name == "SPBlock",
                    "unknown block {name}"
                );
            }
        }
        r.tag(6)?;
    }
    heap.finish(target.model())?;
    Ok(heap)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    fn utf16(s: &str) -> Vec<u8> {
        s.encode_utf16()
            .chain(Some(0))
            .flat_map(u16::to_le_bytes)
            .collect()
    }
    fn var(mut n: usize) -> Vec<u8> {
        let mut b = Vec::new();
        loop {
            let v = (n & 127) as u8;
            n >>= 7;
            b.push(v | if n > 0 { 128 } else { 0 });
            if n == 0 {
                return b;
            }
        }
    }
    fn object(out: &mut Vec<u8>, name: &str, version: u32, payload: &[u8], block: bool) {
        out.extend([5, 5, 1]);
        out.extend(version.to_le_bytes());
        out.extend(version.to_le_bytes());
        out.extend((name.len() as u32).to_le_bytes());
        out.extend(name.as_bytes());
        out.push(6);
        if block {
            out.extend((payload.len() as u32).to_le_bytes());
            while !out.len().is_multiple_of(4) {
                out.push(0);
            }
        }
        out.extend(payload);
        out.push(6);
    }
    fn event(id: u32, payload: &[u8], compressed: bool) -> Vec<u8> {
        if compressed {
            let mut out = vec![0xc1];
            out.extend(var(id as usize));
            out.push(0);
            out.extend(var(payload.len()));
            out.extend(payload);
            out
        } else {
            let padding = (4 - payload.len() % 4) % 4;
            let mut out = ((76 + payload.len() + padding) as u32)
                .to_le_bytes()
                .to_vec();
            out.extend(id.to_le_bytes());
            out.extend([0; 68]);
            out.extend((payload.len() as u32).to_le_bytes());
            out.extend(payload);
            out.extend(vec![0; padding]);
            out
        }
    }
    fn fixture(compressed: bool, node_index: u32) -> Vec<u8> {
        fixture_for_pid(compressed, node_index, 123)
    }
    pub(crate) fn fixture_for_pid(compressed: bool, node_index: u32, pid: u32) -> Vec<u8> {
        fixture_for_graph(compressed, node_index, pid, &[(0x1000, ACHIEVEMENTS, &[])])
    }
    pub(super) fn fixture_for_graph(
        compressed: bool,
        node_index: u32,
        pid: u32,
        objects: &[(u64, &str, &[u64])],
    ) -> Vec<u8> {
        let mut out = b"Nettrace".to_vec();
        out.extend(20u32.to_le_bytes());
        out.extend(b"!FastSerialization.1");
        let mut trace = vec![0; 32];
        trace.extend(8u32.to_le_bytes());
        trace.extend(pid.to_le_bytes());
        trace.extend([0; 8]);
        object(&mut out, "Trace", 4, &trace, false);
        let mut metadata = Vec::new();
        let mut events = Vec::new();
        for (mid, id) in [(1u32, 1u32), (2, 15), (3, 18), (4, 2), (5, 19)] {
            let mut p = mid.to_le_bytes().to_vec();
            p.extend(utf16("Microsoft-Windows-DotNETRuntime"));
            p.extend(id.to_le_bytes());
            p.extend(utf16("test"));
            p.extend([0; 16]);
            metadata.extend(event(0, &p, compressed));
        }
        let mut start = 7u32.to_le_bytes().to_vec();
        start.extend(2u32.to_le_bytes());
        start.extend([0; 8]);
        events.extend(event(1, &start, compressed));
        let count = (objects.len() as u32).to_le_bytes();
        let mut types = count.to_vec();
        types.extend([0; 2]);
        let mut nodes = node_index.to_le_bytes().to_vec();
        nodes.extend(count);
        nodes.extend([0; 2]);
        let mut edges = Vec::new();
        for &(address, name, refs) in objects {
            let ty = address + 0x1000;
            types.extend(ty.to_le_bytes());
            types.extend([0; 17]);
            types.extend(utf16(name));
            types.extend([0; 4]);
            for n in [address, 160, ty, refs.len() as u64] {
                nodes.extend(n.to_le_bytes());
            }
            edges.extend_from_slice(refs);
        }
        for (i, chunk) in edges.chunks(3).enumerate() {
            let mut block = (i as u32).to_le_bytes().to_vec();
            block.extend((chunk.len() as u32).to_le_bytes());
            block.extend([0; 2]);
            for addr in chunk {
                block.extend(addr.to_le_bytes());
                block.extend([0; 4]);
            }
            events.extend(event(5, &block, compressed));
        }
        events.extend(event(3, &nodes, compressed));
        events.extend(event(2, &types, compressed));
        events.extend(event(4, &7u32.to_le_bytes(), compressed));
        for (name, data) in [("MetadataBlock", metadata), ("EventBlock", events)] {
            let mut block = 20u16.to_le_bytes().to_vec();
            block.extend((compressed as u16).to_le_bytes());
            block.extend([0; 16]);
            block.extend(data);
            object(&mut out, name, 2, &block, true);
        }
        out.push(1);
        out
    }
    #[test]
    fn heap_events_serialize_in_numeric_id_order() {
        let mut heap = Heap::default();
        heap.events.extend([(15, 4), (2, 3), (1, 7)]);
        let text = serde_json::to_string(&heap).unwrap();
        assert!(text.contains(r#""events":{"1":7,"2":3,"15":4}"#));
    }

    #[test]
    fn compressed_and_uncompressed_resolve_identically() {
        for compressed in [false, true] {
            let bytes = fixture(compressed, 0);
            let mut completed = 0;
            let heap = parse(bytes.as_slice(), || completed += 1).unwrap();
            assert_eq!(completed, 1);
            assert!(heap.complete);
            assert_eq!(heap.pid, 123);
            assert_eq!(
                heap.objects[0],
                Object {
                    address: 0x1000,
                    type_id: 0x2000,
                    size: 160,
                    type_name: "AchievementModel".into()
                }
            );
        }
    }
    #[test]
    fn rejects_truncated_stream_and_missing_node_block() {
        let bytes = fixture(true, 0);
        assert!(parse(&bytes[..bytes.len() - 3], || {}).is_err());
        assert!(
            parse(fixture(true, 1).as_slice(), || {})
                .unwrap_err()
                .to_string()
                .contains("node block")
        );
    }
    #[test]
    fn rejects_unsupported_version_and_overflow_varint() {
        let mut bytes = fixture(true, 0);
        bytes[35] = 6;
        assert!(parse(bytes.as_slice(), || {}).is_err());
        assert!(Input::new([255u8; 10].as_slice()).var().is_err());
    }
}
