"""Quantize SimReady GLB indices and normals while retaining positions and UVs."""
import json
import math
import struct
import sys
from pathlib import Path


def quantize_glb(data: bytes) -> bytes:
    magic, version, total, json_size, json_tag = struct.unpack_from("<4sIII4s", data)
    if (magic, version, total, json_tag) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError("Expected a GLB v2 file")
    bin_size, bin_tag = struct.unpack_from("<I4s", data, 20 + json_size)
    if bin_tag != b"BIN\0" or 28 + json_size + bin_size != len(data):
        raise ValueError("Expected one GLB binary chunk")
    doc = json.loads(data[20:20 + json_size])
    payload = memoryview(data)[28 + json_size:]
    accessors = doc["accessors"]
    views = doc["bufferViews"]
    references = [0] * len(views)
    for owner in [*accessors, *doc.get("images", [])]:
        if "bufferView" in owner:
            references[owner["bufferView"]] += 1
    replacements = {}
    quantized_normals = False

    def source(index, component, count, kind):
        accessor = accessors[index]
        view_id = accessor.get("bufferView")
        if view_id is None:
            return None
        view = views[view_id]
        if (accessor["componentType"] != component or accessor["type"] != kind
                or "sparse" in accessor or accessor.get("byteOffset", 0)
                or references[view_id] != 1 or view.get("byteStride", 0)
                or view["byteLength"] != accessor["count"] * count):
            return None
        offset = view.get("byteOffset", 0)
        return accessor, view_id, payload[offset:offset + view["byteLength"]]

    for mesh in doc["meshes"]:
        for primitive in mesh["primitives"]:
            if "indices" in primitive:
                entry = source(primitive["indices"], 5125, 4, "SCALAR")
                if entry:
                    accessor, view_id, raw = entry
                    values = [v for v, in struct.iter_unpack("<I", raw)]
                    # The maximum value for the type is reserved for primitive restart.
                    if values and max(values) < 65535:
                        replacements[view_id] = struct.pack(f"<{len(values)}H", *values)
                        accessor["componentType"] = 5123

            normal = primitive["attributes"].get("NORMAL")
            entry = source(normal, 5126, 12, "VEC3") if normal is not None else None
            if entry:
                accessor, view_id, raw = entry
                packed = bytearray()
                mins = [127] * 3
                maxs = [-127] * 3
                for vector in struct.iter_unpack("<3f", raw):
                    length = math.hypot(*vector)
                    if not math.isfinite(length) or length < 1e-8:
                        break
                    values = [round(value * 127 / length) for value in vector]
                    for axis, value in enumerate(values):
                        mins[axis] = min(mins[axis], value)
                        maxs[axis] = max(maxs[axis], value)
                    packed.extend(struct.pack("<3bx", *values))
                else:
                    views[view_id]["byteStride"] = 4
                    replacements[view_id] = packed
                    accessor.update(componentType=5120, normalized=True)
                    if "min" in accessor:
                        accessor["min"] = mins
                    if "max" in accessor:
                        accessor["max"] = maxs
                    quantized_normals = True

    if not replacements:
        return data
    if quantized_normals:
        for key in ("extensionsUsed", "extensionsRequired"):
            extensions = doc.setdefault(key, [])
            if "KHR_mesh_quantization" not in extensions:
                extensions.append("KHR_mesh_quantization")

    binary = bytearray()
    for i, view in enumerate(views):
        offset = view.get("byteOffset", 0)
        raw = replacements.get(i, payload[offset:offset + view["byteLength"]])
        binary.extend(b"\0" * (-len(binary) % 4))
        view.update(byteOffset=len(binary), byteLength=len(raw))
        binary.extend(raw)
    doc["buffers"][0]["byteLength"] = len(binary)
    binary.extend(b"\0" * (-len(binary) % 4))
    metadata = json.dumps(doc, separators=(",", ":")).encode()
    metadata += b" " * (-len(metadata) % 4)
    total = 28 + len(metadata) + len(binary)
    return (struct.pack("<4sIII4s", b"glTF", 2, total, len(metadata), b"JSON")
            + metadata + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


if __name__ == "__main__":
    for filename in sys.argv[1:]:
        path = Path(filename)
        original = path.read_bytes()
        packed = quantize_glb(original)
        if packed != original:
            path.write_bytes(packed)
            report = path.with_suffix(".report.json")
            if report.exists():
                stats = json.loads(report.read_text())
                stats["glb_bytes"] = len(packed)
                report.write_text(json.dumps(stats, indent=2))
        print(f"{path}: {len(original):,} → {len(packed):,} bytes")
