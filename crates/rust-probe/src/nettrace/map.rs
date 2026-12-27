use super::{Heap, Input, Object};
use anyhow::{Context, Result, ensure};
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct MapTargets {
    pub model: Object,
    pub ui: Option<MapUiTargets>,
}

#[derive(Debug, Clone)]
pub struct MapUiTargets {
    pub view: Object,
    pub entity: Object,
    pub movement: Object,
    pub tiles: Object,
    pub base: Object,
    /// The two Vector2D entries of this entity's property map, in reference order.
    pub properties: Vec<Object>,
    /// Direct Vector2D references from movement, entity, view and tiles, respectively.
    pub vectors: [Vec<Object>; 4],
}

const VIEW: &str = "CSharpScript.Game.Module.WorldMap.WorldMapView";
const ENTITY: &str = "CSharpScript.Game.Module.WorldMap.ViewComponent.WorldMapUiEntity";
const MOVE: &str = "CSharpScript.Game.Module.WorldMap.ViewComponent.WorldMapMoveComponent";
const BASE: &str = "CSharpScript.Game.Module.Map.View.BaseMap.BaseMap";
const TILES: &str = "CSharpScript.Game.Module.Map.View.BaseMap.Assistant.MapTileMgr";
const VECTOR: &str = "Vector2D";
const PROPERTIES: &str = "PropertyMap<OneOf<System.Int32,System.String>,OneOf<Vector2D,UnrealEngine.FVector2D,System.Int32>>";
const DICTIONARY: &str = "System.Collections.Generic.Dictionary<OneOf<System.Int32,System.String>,PropertyEntry<OneOf<Vector2D,UnrealEngine.FVector2D,System.Int32>>>";
const ENTRIES: &str = "System.Collections.Generic.Dictionary.Entry<OneOf<System.Int32,System.String>,PropertyEntry<OneOf<Vector2D,UnrealEngine.FVector2D,System.Int32>>>[]";

// BulkNode and BulkEdge are delivered in independent blocks. The per-node
// counts partition the concatenated stream of edges, including unrelated nodes.
#[derive(Default, Debug)]
pub(super) struct Links {
    ends: Vec<usize>,
    addresses: Vec<u64>,
    block: u32,
}

impl Links {
    pub(super) fn node(&mut self, count: u64) -> Result<()> {
        let start = self.ends.last().copied().unwrap_or_default();
        self.ends.push(
            start
                .checked_add(usize::try_from(count)?)
                .context("edge count overflow")?,
        );
        Ok(())
    }

    pub(super) fn edges(&mut self, payload: &[u8]) -> Result<()> {
        let mut p = Input::new(payload);
        let index = p.u32()?;
        ensure!(
            index == self.block,
            "missing/reordered edge block: {index}, expected {}",
            self.block
        );
        self.block += 1;
        let count = p.u32()? as usize;
        p.u16()?;
        let edges = &payload[p.pos..];
        ensure!(
            edges.len() == count * 12,
            "BulkEdge payload length mismatch"
        );
        // Each x64 edge contains a target address followed by a 32-bit field ID.
        self.addresses.extend(
            edges
                .as_chunks::<12>()
                .0
                .iter()
                .map(|edge| u64::from_le_bytes(edge[..8].try_into().unwrap())),
        );
        Ok(())
    }

    fn resolve(&self, heap: &Heap) -> Result<Option<MapUiTargets>> {
        ensure!(
            self.ends.last().copied().unwrap_or_default() == self.addresses.len(),
            "BulkNode and BulkEdge counts differ"
        );
        let mut graph = MapGraph::default();
        let types: HashMap<_, _> = heap
            .types
            .iter()
            .filter_map(|(&id, name)| {
                matches!(
                    name.as_str(),
                    VIEW | ENTITY
                        | MOVE
                        | BASE
                        | TILES
                        | VECTOR
                        | PROPERTIES
                        | DICTIONARY
                        | ENTRIES
                )
                .then_some((id, name))
            })
            .collect();
        let mut start = 0;
        for (&(address, size, type_id), &end) in heap.nodes.iter().zip(&self.ends) {
            if let Some(&name) = types.get(&type_id) {
                let object = Object {
                    address,
                    size,
                    type_id,
                    type_name: name.clone(),
                };
                graph
                    .nodes
                    .insert(address, (object, &self.addresses[start..end]));
            }
            start = end;
        }
        Ok(graph.ui())
    }
}

impl Heap {
    pub(crate) fn into_map_targets(mut self) -> Result<MapTargets> {
        let ui = self
            .links
            .take()
            .context("map links not requested")?
            .resolve(&self)?;
        Ok(MapTargets {
            model: self.objects.remove(0),
            ui,
        })
    }
}

#[derive(Default)]
struct MapGraph<'a> {
    nodes: HashMap<u64, (Object, &'a [u64])>,
}

impl MapGraph<'_> {
    fn objects(&self, ty: &'static str) -> impl Iterator<Item = &Object> {
        self.nodes
            .values()
            .map(|(obj, _)| obj)
            .filter(move |obj| obj.type_name == ty)
    }

    fn children(&self, parent: &Object, ty: &'static str) -> impl Iterator<Item = &Object> {
        self.nodes[&parent.address]
            .1
            .iter()
            .filter_map(|addr| self.nodes.get(addr))
            .map(|(obj, _)| obj)
            .filter(move |obj| obj.type_name == ty)
    }

    fn child(&self, parent: &Object, ty: &'static str) -> Option<&Object> {
        let mut children = self.children(parent, ty);
        let first = children.next()?;
        children
            .all(|obj| obj.address == first.address)
            .then_some(first)
    }

    fn ui(&self) -> Option<MapUiTargets> {
        // Closed views and the minimap can retain objects of the same types.
        // Only use a single, fully linked world-map instance.
        let mut matches = self.objects(MOVE).filter_map(|movement| {
            let entity = self.child(movement, ENTITY)?;
            let base = self.child(entity, BASE)?;
            let tiles = self.child(base, TILES)?;
            let mut views = self
                .objects(VIEW)
                .filter(|view| self.child(view, BASE) == Some(base));
            let view = views.next()?;
            views
                .next()
                .is_none()
                .then_some((movement, entity, base, tiles, view))
        });
        let (movement, entity, base, tiles, view) = matches.next()?;
        if matches.next().is_some() {
            return None;
        }
        let vectors = |parent: &Object| self.children(parent, VECTOR).cloned().collect::<Vec<_>>();
        let properties = [PROPERTIES, DICTIONARY, ENTRIES]
            .into_iter()
            .try_fold(entity, |parent, ty| self.child(parent, ty))
            .map(vectors)
            .filter(|refs| refs.len() == 2)
            .unwrap_or_default();
        Some(MapUiTargets {
            view: view.clone(),
            entity: entity.clone(),
            movement: movement.clone(),
            tiles: tiles.clone(),
            base: base.clone(),
            properties,
            vectors: [movement, entity, view, tiles].map(vectors),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nettrace::{
        WORLD_MAP, check_world_map, map_targets, parse, tests::fixture_for_graph,
    };

    #[test]
    fn resolves_only_connected_world_view_and_keeps_reference_order() {
        let nodes: &[(u64, &str, &[u64])] = &[
            (1, WORLD_MAP, &[]),
            (2, "MiniMap", &[3]),
            (3, TILES, &[21]),
            (4, VIEW, &[5]),
            (5, BASE, &[]),
            (6, MOVE, &[7]),
            (7, ENTITY, &[5]),
            (8, MOVE, &[22, 9, 20, 22]),
            (9, ENTITY, &[10, 21, 13]),
            (10, BASE, &[11]),
            (11, TILES, &[22]),
            (12, VIEW, &[10, 20]),
            (13, PROPERTIES, &[14, 22]),
            (14, DICTIONARY, &[15]),
            (15, ENTRIES, &[21, 16, 20]),
            (16, "Other", &[22]),
            (20, VECTOR, &[]),
            (21, VECTOR, &[]),
            (22, VECTOR, &[]),
        ];
        for compressed in [false, true] {
            let bytes = fixture_for_graph(compressed, 0, 123, nodes);
            let targets = map_targets(bytes.as_slice()).unwrap();
            let ui = targets.ui.unwrap();
            assert_eq!(targets.model.address, 1);
            assert_eq!(ui.view.address, 12);
            assert_eq!(ui.tiles.address, 11);
            let ids = |refs: Vec<Object>| refs.into_iter().map(|r| r.address).collect::<Vec<_>>();
            assert_eq!(ids(ui.properties), [21, 20]);
            assert_eq!(
                ui.vectors.map(ids),
                [vec![22, 20, 22], vec![21], vec![20], vec![22]]
            );
            assert!(parse(bytes.as_slice(), || {}).unwrap().links.is_none());
        }
    }

    #[test]
    fn model_only_when_world_view_is_absent_or_ambiguous() {
        let mut nodes: Vec<(u64, &str, &[u64])> = vec![
            (1, WORLD_MAP, &[]),
            (2, MOVE, &[3]),
            (3, ENTITY, &[4]),
            (4, BASE, &[5]),
            (5, TILES, &[]),
            (6, VIEW, &[7]),
            (7, BASE, &[]),
        ];
        let read = |objects: &[_]| {
            let bytes = fixture_for_graph(true, 0, 123, objects);
            check_world_map(bytes.as_slice()).unwrap();
            map_targets(bytes.as_slice()).unwrap().ui
        };
        assert!(read(&nodes).is_none());
        nodes.push((8, VIEW, &[4]));
        assert!(read(&nodes).unwrap().properties.is_empty());
        nodes.push((9, VIEW, &[4]));
        assert!(read(&nodes).is_none());
    }

    #[test]
    fn rejects_missing_or_reordered_edge_data() {
        let mut links = Links::default();
        links.node(1).unwrap();
        assert!(links.resolve(&Heap::default()).is_err());
        assert!(links.edges(&1u32.to_le_bytes()).is_err());
    }
}
