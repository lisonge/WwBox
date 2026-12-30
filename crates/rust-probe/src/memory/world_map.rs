use super::{Field, Reader};
use crate::nettrace::Object;
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::collections::HashMap;
mod ui;
pub use ui::MapUiFrame;

// CSV order. Each optional observation is independent: unavailable data must
// not look like a zero coordinate or interrupt the rest of the experiment.
const COLUMNS: [(&str, &str); 12] = [
    ("map_scale_min", "MapScaleMin"),
    ("map_scale_max", "MapScaleMax"),
    ("scale_tier", "<ScaleTier>k__BackingField"),
    ("world_map_id", "WorldMapId"),
    ("multi_map_id", "WorldMapCurrentMultiMapId"),
    ("gravity", "WorldMapSelectGravityInner"),
    ("multi_map_visible", "IsMultiMapVisible"),
    ("range_visible", "IsMapRangeVisible"),
    ("pointer_world", "LastWorldMapPointerWorldPosition"),
    ("map_range", "MapRangeInfo"),
    ("area_cache_map", "DisplayAreaCacheKeyMap"),
    ("area_cache_area", "DisplayAreaCacheKeyArea"),
];

#[derive(Debug)]
pub struct MapFrame {
    pub scale: f32,
    pub values: [Value; COLUMNS.len()],
}

impl MapFrame {
    pub fn columns() -> impl Iterator<Item = &'static str> {
        COLUMNS.iter().map(|(label, _)| *label)
    }
}

fn field_label(name: &str) -> &str {
    name.strip_prefix('<')
        .and_then(|s| s.strip_suffix(">k__BackingField"))
        .unwrap_or(name)
        .trim_start_matches('_')
}

// Prefer X, <X>k__BackingField, _X, then m_X. The raw name breaks ties
// and keeps the first reported read error stable across hash seeds.
fn ordered_fields(fields: &HashMap<String, Field>) -> Vec<(&str, &Field)> {
    let mut entries: Vec<_> = fields
        .iter()
        .map(|(name, field)| (name.as_str(), field))
        .collect();
    entries.sort_unstable_by_key(|&(name, _)| {
        let priority = match field_label(name).as_bytes() {
            [b'm' | b'M', b'_', ..] => 3,
            _ if name.starts_with('_') => 2,
            _ if name.starts_with('<') => 1,
            _ => 0,
        };
        (priority, name)
    });
    entries
}

impl Reader<'_> {
    pub fn map_frame(&mut self, model: &Object) -> Result<MapFrame> {
        self.reads.clear();
        let scale = self.map_scale(model)?;
        let class = self.class(model.address)?;
        let fields = self.fields(class)?;
        let values = COLUMNS.map(|(_, name)| {
            let result = fields.get(name).context("field missing").and_then(|field| {
                ensure!(
                    !field.is_static && (16..model.size).contains(&field.offset),
                    "invalid field"
                );
                self.map_value(model.address + field.offset, field, 0)
            });
            result.unwrap_or_else(|e| json!({"error": e.to_string()}))
        });
        Ok(MapFrame { scale, values })
    }

    fn map_value(&mut self, at: u64, field: &Field, depth: u8) -> Result<Value> {
        match field.kind {
            2 => Ok(json!(self.bytes(at, 1)?[0] != 0)),
            4 => Ok(json!(self.bytes(at, 1)?[0] as i8)),
            5 => Ok(json!(self.bytes(at, 1)?[0])),
            6 => Ok(json!(i16::from_le_bytes(
                self.bytes(at, 2)?.try_into().unwrap()
            ))),
            7 => Ok(json!(u16::from_le_bytes(
                self.bytes(at, 2)?.try_into().unwrap()
            ))),
            8 => Ok(json!(self.integer(at)?)),
            9 => Ok(json!(self.integer(at)? as u32)),
            12 => {
                let value = f32::from_bits(self.integer(at)? as u32);
                ensure!(value.is_finite(), "non-finite float");
                Ok(json!(value))
            }
            13 => {
                let value = f64::from_bits(self.pointer(at)?);
                ensure!(value.is_finite(), "non-finite double");
                Ok(json!(value))
            }
            17 => {
                let fields = self.required(field.data, &["value__"])?;
                let inner = &fields["value__"];
                ensure!((4..=9).contains(&inner.kind), "unsupported enum");
                self.map_value(at, inner, depth)
            }
            21 if depth == 0 => {
                let class = self.pointer(field.data + 32)?;
                let name = self.class_name(class)?;
                if name == "Nullable`1" {
                    let fields = self.required(class, &["hasValue", "value"])?;
                    let value = &fields["value"];
                    return match self.bytes(at + fields["hasValue"].offset - 16, 1)?[0] {
                        0 => Ok(Value::Null),
                        1 => self.map_value(at + value.offset - 16, value, depth + 1),
                        _ => bail!("invalid nullable flag"),
                    };
                }
                // Only inspect the value of an observable scalar, never its subscribers.
                let fields = self.fields(class)?;
                let value = [
                    "value",
                    "_value",
                    "Value",
                    "<Value>k__BackingField",
                    "m_Value",
                ]
                .iter()
                .find_map(|key| fields.get(*key))
                .filter(|f| !f.is_static && f.offset >= 16 && matches!(f.kind, 2 | 4..=9 | 17));
                let Some(value) = value else {
                    return Ok(
                        json!({"unsupported":name,"members":fields.keys().collect::<std::collections::BTreeSet<_>>()}),
                    );
                };
                let object = self.pointer(at)?;
                if object == 0 {
                    return Ok(Value::Null);
                }
                ensure!(self.class(object)? == class, "unexpected {name} instance");
                self.map_value(object + value.offset, value, depth + 1)
            }
            18 if depth < 2 => {
                let object = self.pointer(at)?;
                if object == 0 {
                    return Ok(Value::Null);
                }
                let class = self.class(object)?;
                let name = self.class_name(class)?;
                let fields = self.fields(class)?;
                let mut result = json!({"type":name});
                for (key, member) in ordered_fields(&fields) {
                    if member.is_static || member.offset < 16 {
                        continue;
                    }
                    let label = field_label(key);
                    if matches!(
                        label.to_ascii_lowercase().as_str(),
                        "x" | "y"
                            | "z"
                            | "w"
                            | "minx"
                            | "miny"
                            | "maxx"
                            | "maxy"
                            | "min"
                            | "max"
                            | "left"
                            | "top"
                            | "right"
                            | "bottom"
                            | "origin"
                            | "center"
                            | "position"
                            | "location"
                            | "size"
                            | "radius"
                            | "range"
                            | "extent"
                            | "width"
                            | "height"
                            | "start"
                            | "end"
                            | "mapid"
                            | "worldmapid"
                    ) {
                        if result.get(label).is_none() {
                            result[label] = self
                                .map_value(object + member.offset, member, depth + 1)
                                .unwrap_or_else(|e| json!({"error":e.to_string()}));
                        }
                    } else if result["other_fields"].get(label).is_none() {
                        // Record shape only for opaque wrappers. Never dereference native handles.
                        result["other_fields"][label] = json!(member.kind);
                    }
                }
                Ok(result)
            }
            kind => bail!("unsupported field kind {kind}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, collections::HashMap};

    fn field(offset: u64, kind: u8, data: u64) -> Field {
        Field {
            offset,
            kind,
            data,
            is_static: false,
        }
    }

    #[test]
    fn independent_fields_preserve_empty_ids_and_coordinates() {
        let present = Cell::new(1u8);
        let mut reader = Reader::with_reader(|a, n| {
            Ok(match (a, n) {
                (100, 8) => 200u64.to_le_bytes().to_vec(),
                (200, 8) => 300u64.to_le_bytes().to_vec(),
                (116, 4) => 2.5f32.to_le_bytes().to_vec(),
                (120, 1) => vec![present.get()],
                (124, 4) => 902i32.to_le_bytes().to_vec(),
                (432, 8) => 500u64.to_le_bytes().to_vec(),
                (128, 1) => vec![3],
                (132, 8) => 600u64.to_le_bytes().to_vec(),
                (600, 8) => 700u64.to_le_bytes().to_vec(),
                (700, 8) => 800u64.to_le_bytes().to_vec(),
                (616, 4) => 0f32.to_le_bytes().to_vec(),
                (620, 4) => (-82.5f32).to_le_bytes().to_vec(),
                (624, 4) => 99f32.to_le_bytes().to_vec(),
                _ => panic!("Unexpected read {a}/{n}"),
            })
        });
        reader.names.extend([
            (300, "WorldMapModel".into()),
            (500, "Nullable`1".into()),
            (800, "Point".into()),
        ]);
        reader.fields.insert(
            300,
            HashMap::from([
                ("MapScale".into(), field(16, 12, 0)),
                ("WorldMapId".into(), field(20, 21, 400)),
                ("<ScaleTier>k__BackingField".into(), field(28, 17, 900)),
                ("LastWorldMapPointerWorldPosition".into(), field(32, 18, 0)),
            ]),
        );
        reader.fields.insert(
            500,
            HashMap::from([
                ("hasValue".into(), field(16, 2, 0)),
                ("value".into(), field(20, 8, 0)),
            ]),
        );
        reader.fields.insert(
            800,
            HashMap::from([
                ("X".into(), field(16, 12, 0)),
                ("_X".into(), field(24, 12, 0)),
                ("Y".into(), field(20, 12, 0)),
            ]),
        );
        reader
            .fields
            .insert(900, HashMap::from([("value__".into(), field(16, 5, 0))]));
        let model = Object {
            type_name: crate::nettrace::WORLD_MAP.into(),
            address: 100,
            size: 40,
            type_id: 1,
        };
        let frame = reader.map_frame(&model).unwrap();
        let values = MapFrame::columns()
            .zip(frame.values)
            .collect::<HashMap<_, _>>();
        assert_eq!(values["world_map_id"], 902);
        assert_eq!(values["scale_tier"], 3);
        assert_eq!(
            values["pointer_world"],
            json!({"type":"Point","X":0.0,"Y":-82.5})
        );
        assert!(values["map_range"]["error"].is_string());
        present.set(0);
        assert!(reader.map_frame(&model).unwrap().values[3].is_null());
    }
}
