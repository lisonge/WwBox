//! Hand-rolled protobuf helpers: only varint and length-delimited fields are needed.

/// Encode a base-128 varint.
pub fn varint(mut value: u64) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let byte = (value & 0x7F) as u8;
        value >>= 7;
        if value == 0 {
            out.push(byte);
            return out;
        }
        out.push(byte | 0x80);
    }
}

fn key(field: u32, wire_type: u32) -> Vec<u8> {
    varint(((field as u64) << 3) | wire_type as u64)
}

pub fn f_varint(field: u32, value: u64) -> Vec<u8> {
    let mut out = key(field, 0);
    out.extend(varint(value));
    out
}

pub fn f_bytes(field: u32, data: &[u8]) -> Vec<u8> {
    let mut out = key(field, 2);
    out.extend(varint(data.len() as u64));
    out.extend_from_slice(data);
    out
}

pub fn f_str(field: u32, text: &str) -> Vec<u8> {
    f_bytes(field, text.as_bytes())
}

/// Concatenate protobuf fragments: `cat(&[f_varint(1, 1), f_str(2, "x")])`.
pub fn cat(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::new();
    for part in parts {
        out.extend_from_slice(part);
    }
    out
}

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Varint(u64),
    Bytes(Vec<u8>),
    Fixed32(u32),
    Fixed64(u64),
}

/// Parse a protobuf message into `{field_number: [values]}` preserving order of
/// appearance. Unknown wire types abort with `None` (treated as "not protobuf").
pub fn parse(data: &[u8]) -> Option<Vec<(u32, Value)>> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < data.len() {
        let (k, next) = read_varint(data, i)?;
        i = next;
        let field = (k >> 3) as u32;
        let wire = (k & 7) as u32;
        if field == 0 {
            return None;
        }
        let value = match wire {
            0 => {
                let (v, next) = read_varint(data, i)?;
                i = next;
                Value::Varint(v)
            }
            1 => {
                if i + 8 > data.len() {
                    return None;
                }
                let v = u64::from_le_bytes(data[i..i + 8].try_into().ok()?);
                i += 8;
                Value::Fixed64(v)
            }
            2 => {
                let (len, next) = read_varint(data, i)?;
                i = next;
                let len = usize::try_from(len).ok()?;
                if i + len > data.len() {
                    return None;
                }
                let v = data[i..i + len].to_vec();
                i += len;
                Value::Bytes(v)
            }
            5 => {
                if i + 4 > data.len() {
                    return None;
                }
                let v = u32::from_le_bytes(data[i..i + 4].try_into().ok()?);
                i += 4;
                Value::Fixed32(v)
            }
            _ => return None,
        };
        out.push((field, value));
    }
    Some(out)
}

fn read_varint(data: &[u8], mut i: usize) -> Option<(u64, usize)> {
    let mut shift = 0u32;
    let mut value = 0u64;
    loop {
        let byte = *data.get(i)?;
        i += 1;
        value |= u64::from(byte & 0x7F) << shift;
        if byte & 0x80 == 0 {
            return Some((value, i));
        }
        shift += 7;
        if shift >= 64 {
            return None;
        }
    }
}

/// Field-grouped view over a parsed message.
#[derive(Debug, Default, Clone)]
pub struct Message {
    fields: std::collections::BTreeMap<u32, Vec<Value>>,
}

impl Message {
    pub fn parse(data: &[u8]) -> Option<Self> {
        let fields = parse(data)?;
        let mut grouped: std::collections::BTreeMap<u32, Vec<Value>> = Default::default();
        for (field, value) in fields {
            grouped.entry(field).or_default().push(value);
        }
        Some(Self { fields: grouped })
    }
    pub fn get(&self, field: u32) -> Option<&Value> {
        self.fields.get(&field)?.first()
    }
    pub fn all(&self, field: u32) -> &[Value] {
        self.fields.get(&field).map(Vec::as_slice).unwrap_or(&[])
    }
    /// Iterate over all (field, value) pairs in field order.
    pub fn all_fields(&self) -> impl Iterator<Item = (u32, &Value)> {
        self.fields.iter().flat_map(|(field, values)| {
            values.iter().map(move |value| (*field, value))
        })
    }
    pub fn varint(&self, field: u32, default: u64) -> u64 {
        match self.get(field) {
            Some(Value::Varint(v)) => *v,
            Some(Value::Fixed32(v)) => u64::from(*v),
            Some(Value::Fixed64(v)) => *v,
            _ => default,
        }
    }
    pub fn bytes(&self, field: u32) -> Option<&[u8]> {
        match self.get(field) {
            Some(Value::Bytes(v)) => Some(v),
            _ => None,
        }
    }
    pub fn string(&self, field: u32) -> Option<String> {
        self.bytes(field)
            .and_then(|v| String::from_utf8(v.to_vec()).ok())
    }
    pub fn sub(&self, field: u32) -> Option<Message> {
        Message::parse(self.bytes(field)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_varint_fields() {
        let encoded = f_varint(7, 64);
        let parsed = Message::parse(&encoded).unwrap();
        assert_eq!(parsed.varint(7, 0), 64);
    }

    #[test]
    fn roundtrip_nested_message() {
        let inner = f_str(1, "abc");
        let outer = f_bytes(2, &inner);
        let parsed = Message::parse(&outer).unwrap();
        let sub = parsed.sub(2).unwrap();
        assert_eq!(sub.string(1).as_deref(), Some("abc"));
    }

    #[test]
    fn rejects_garbage() {
        assert!(Message::parse(&[0x00]).is_none()); // field 0
        assert!(Message::parse(&[0x0F]).is_none()); // wire type 7
        assert!(Message::parse(&[0x0A, 0x05, 0x01]).is_none()); // truncated bytes
    }
}
