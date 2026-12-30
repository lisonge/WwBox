use super::{Field, Object, Reader, field_label, ordered_fields};
use crate::nettrace::MapUiTargets;
use anyhow::{Result, ensure};
use serde_json::{Value, json};

pub struct MapUiFrame {
    pub values: [Value; 6],
}

impl MapUiFrame {
    pub const COLUMNS: [&str; 6] = [
        "ui_linked",
        "movement",
        "entity",
        "view",
        "tiles",
        "property_vectors",
    ];
}

fn observed(value: Result<Value>) -> Value {
    value.unwrap_or_else(|e| json!({"error": e.to_string()}))
}

fn reference(field: &Field, owner: &Object) -> bool {
    !field.is_static
        && matches!(field.kind, 18 | 28)
        && field.offset >= 16
        && field.offset + 8 <= owner.size
}

impl Reader<'_> {
    pub fn map_ui_frame(&mut self, ui: &MapUiTargets) -> MapUiFrame {
        let mut values = [const { Value::Null }; 6];
        values[0] = observed(self.ui_linked(ui));
        // A closed view may remain in the heap, along with its old coordinates.
        if values[0] != false {
            let owners = [&ui.movement, &ui.entity, &ui.view, &ui.tiles];
            for (i, owner) in owners.into_iter().enumerate() {
                values[i + 1] = observed(self.owner_values(owner, &ui.vectors[i]));
            }
            // These slots are trace order, not dictionary keys or world axes.
            values[5] = Value::Array(
                ui.properties
                    .iter()
                    .map(|v| observed(self.vector_value(v.address, v.size)))
                    .collect(),
            );
        }
        MapUiFrame { values }
    }

    fn checked_class(&mut self, object: &Object) -> Result<u64> {
        let class = self.class(object.address)?;
        let expected = object.type_name.rsplit('.').next().unwrap();
        ensure!(self.class_name(class)? == expected, "{expected} changed");
        Ok(class)
    }

    fn ui_linked(&mut self, ui: &MapUiTargets) -> Result<Value> {
        let class = self.checked_class(&ui.entity)?;
        let base = self.checked_class(&ui.base)?;
        let mut known = false;
        let mut first_error = None;
        let fields = self.fields(class)?;
        for (_, field) in ordered_fields(&fields) {
            if !reference(field, &ui.entity) {
                continue;
            }
            match self.pointer(ui.entity.address + field.offset) {
                Ok(address) if address == ui.base.address => return Ok(Value::Bool(true)),
                Ok(_) => known |= field.data == base,
                Err(error) => {
                    first_error.get_or_insert(error);
                }
            }
        }
        if let Some(error) = first_error {
            return Err(error);
        }
        Ok(if known {
            Value::Bool(false)
        } else {
            Value::Null
        })
    }

    fn owner_values(&mut self, owner: &Object, vectors: &[Object]) -> Result<Value> {
        let class = self.checked_class(owner)?;
        let fields = self.fields(class)?;
        let mut result = json!({});
        let mut named = 0;
        let mut matched = Vec::new();
        let vector_class = vectors.first().and_then(|v| self.checked_class(v).ok());
        for (name, field) in ordered_fields(&fields) {
            if field.is_static || field.offset < 16 || field.offset >= owner.size {
                continue;
            }
            let at = owner.address + field.offset;
            if reference(field, owner) {
                let ptr = self.pointer(at)?;
                let target = vectors.iter().find(|v| v.address == ptr);
                if target.is_none() && Some(field.data) != vector_class {
                    continue;
                }
                // Re-read the field on each tick so replacement vectors are followed.
                named += 1;
                matched.push(ptr);
                result[name] = if ptr == 0 {
                    Value::Null
                } else {
                    observed(self.vector_value(ptr, vectors[0].size))
                };
            } else if matches!(field.kind, 12 | 13)
                && field.offset + if field.kind == 12 { 4 } else { 8 } <= owner.size
            {
                result[name] = observed(self.map_value(at, field, 0));
            }
        }
        // Inherited fields can be absent from the class's own field table.
        if named < vectors.len() {
            for (i, v) in vectors.iter().enumerate() {
                if !matched.contains(&v.address) {
                    result[format!("snapshot_{}", i + 1)] =
                        observed(self.vector_value(v.address, v.size));
                }
            }
        }
        Ok(result)
    }

    fn vector_value(&mut self, address: u64, size: u64) -> Result<Value> {
        let class = self.class(address)?;
        ensure!(self.class_name(class)? == "Vector2D", "Vector2D changed");
        let fields = self.fields(class)?;
        let mut result = json!({});
        for (name, field) in ordered_fields(&fields) {
            if field.is_static || field.offset < 16 || !matches!(field.kind, 8 | 9 | 12 | 13) {
                continue;
            }
            let key = match field_label(name).to_ascii_lowercase().as_str() {
                "x" | "m_x" => "x",
                "y" | "m_y" => "y",
                _ => name,
            };
            if result.get(key).is_some() {
                continue;
            }
            let width = if field.kind == 13 { 8 } else { 4 };
            ensure!(field.offset + width <= size, "Invalid vector field");
            result[key] = self.map_value(address + field.offset, field, 0)?;
        }
        if result.get("x").is_none() || result.get("y").is_none() {
            result["members"] = json!(fields.keys().collect::<std::collections::BTreeSet<_>>());
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, collections::HashMap};

    fn field(offset: u64, kind: u8, data: u64) -> Field {
        Field {
            is_static: false,
            offset,
            kind,
            data,
        }
    }

    fn obj(address: u64, name: &str) -> Object {
        Object {
            address,
            type_id: 1,
            size: 40,
            type_name: name.into(),
        }
    }

    fn fixture_targets() -> MapUiTargets {
        MapUiTargets {
            movement: obj(100, "WorldMapMoveComponent"),
            entity: obj(200, "WorldMapUiEntity"),
            view: obj(300, "WorldMapView"),
            tiles: obj(400, "MapTileMgr"),
            base: obj(500, "BaseMap"),
            vectors: std::array::from_fn(|_| vec![obj(600, "Vector2D")]),
            properties: vec![obj(800, "Vector2D"), obj(700, "Vector2D")],
        }
    }

    #[test]
    fn valid_link_wins_over_read_errors_and_unresolved_errors_are_stable() {
        let ui = fixture_targets();
        let linked = Cell::new(500u64);
        let mut reader = Reader::with_reader(|a, n| {
            let word = match (a, n) {
                (200 | 201 | 500 | 501, 8) => a + 1,
                (216, 8) => linked.get(),
                (224 | 232, 8) => anyhow::bail!("Failed at {a}"),
                _ => panic!("Unexpected read {a}/{n}"),
            };
            Ok(word.to_le_bytes().to_vec())
        });
        reader.names.insert(202, ui.entity.type_name.clone());
        reader.names.insert(502, ui.base.type_name.clone());
        reader.fields.insert(
            202,
            HashMap::from([
                ("Z".into(), field(32, 18, 0)),
                ("Map".into(), field(16, 18, 502)),
                ("A".into(), field(24, 18, 0)),
            ]),
        );
        assert_eq!(reader.ui_linked(&ui).unwrap(), true);
        linked.set(0);
        assert_eq!(
            reader.ui_linked(&ui).unwrap_err().to_string(),
            "Failed at 224"
        );
        reader.fields.get_mut(&202).unwrap().clear();
        assert!(reader.ui_linked(&ui).unwrap().is_null());
    }

    #[test]
    fn vector_reads_only_the_preferred_alias_per_axis() {
        let reads = Cell::new(0);
        let mut reader = Reader::with_reader(|a, n| {
            let word = match (a, n) {
                (600 | 601, 8) => a + 1,
                (616 | 624 | 632 | 640 | 648 | 656, 8) => {
                    reads.set(reads.get() + 1);
                    (a as f64).to_bits()
                }
                _ => panic!("Unexpected read {a}/{n}"),
            };
            Ok(word.to_le_bytes().to_vec())
        });
        reader.names.insert(602, "Vector2D".into());
        let aliases = [
            ("X", 40),
            ("x", 48),
            ("<X>k__BackingField", 32),
            ("_X", 24),
            ("m_X", 16),
        ];
        let mut fields = HashMap::from([("Y".into(), field(56, 13, 0))]);
        for (name, offset) in aliases.into_iter().rev() {
            fields.insert(name.into(), field(offset, 13, 0));
        }
        reader.fields.insert(602, fields);
        for (name, offset) in aliases {
            reads.set(0);
            assert_eq!(
                reader.vector_value(600, 64).unwrap(),
                json!({"x":(600 + offset) as f64,"y":656.0})
            );
            assert_eq!(reads.get(), 2);
            reader.fields.get_mut(&602).unwrap().remove(name);
        }
    }

    #[test]
    fn separates_live_fields_from_snapshot_vectors_and_stops_on_detach() {
        let linked = Cell::new(500u64);
        let current = Cell::new(600u64);
        let mut reader = Reader::with_reader(|a, n| {
            let word = match (a, n) {
                (100 | 200 | 300 | 400 | 500, 8) => a + 1,
                (101 | 201 | 301 | 401 | 501, 8) => a + 1,
                (600 | 700 | 800, 8) => 601,
                (601, 8) => 602,
                (116, 8) => current.get(),
                (216, 8) => linked.get(),
                (616, 8) => 0f64.to_bits(),
                (716, 8) => (-3.5f64).to_bits(),
                (624 | 724 | 824, 8) => 25f64.to_bits(),
                (816, 8) => f64::NAN.to_bits(),
                _ => panic!("Unexpected read {a}/{n}"),
            };
            Ok(word.to_le_bytes().to_vec())
        });
        let targets = fixture_targets();
        for owner in [
            &targets.movement,
            &targets.entity,
            &targets.view,
            &targets.tiles,
            &targets.base,
            &targets.vectors[0][0],
        ] {
            reader
                .names
                .insert(owner.address + 2, owner.type_name.clone());
            reader.fields.insert(owner.address + 2, HashMap::new());
        }
        reader
            .fields
            .insert(102, HashMap::from([("Pan".into(), field(16, 18, 602))]));
        reader
            .fields
            .insert(202, HashMap::from([("Map".into(), field(16, 18, 502))]));
        reader.fields.insert(
            602,
            HashMap::from([
                ("<X>k__BackingField".into(), field(16, 13, 0)),
                ("_y".into(), field(24, 13, 0)),
            ]),
        );
        let values = reader.map_ui_frame(&targets).values;
        assert_eq!(values[0], true);
        assert_eq!(values[1]["Pan"], json!({"x":0.0,"y":25.0}));
        for value in &values[2..=4] {
            assert_eq!(value["snapshot_1"], values[1]["Pan"]);
        }
        assert!(values[5][0]["error"].is_string());
        assert_eq!(values[5][1]["x"], -3.5);
        current.set(700);
        assert_eq!(reader.map_ui_frame(&targets).values[1]["Pan"]["x"], -3.5);
        linked.set(0);
        let values = reader.map_ui_frame(&targets).values;
        assert_eq!(values[0], false);
        assert!(values[1..].iter().all(Value::is_null));
    }
}
