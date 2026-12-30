#!/usr/bin/env python3
"""
simready_usd2glb.py — konversi satu aset SimReady (OpenUSD) menjadi satu GLB
ringkas siap-web. Dijalankan via `uv run --with usd-core --with pillow --with numpy`.

Pemakaian: python simready_usd2glb.py <root.usda|root.usd> <out.glb> <tex_max_px>

Cara kerja:
  1. Buka stage (komposisi references/payloads diselesaikan oleh usd-core).
  2. Traverse semua UsdGeom.Mesh (skip invisible/guide/proxy), bake world
     transform ke vertex, triangulasi fan, tangani normals & UV vertex /
     faceVarying, dan GeomSubset → primitive terpisah per material.
  3. Material: jaringan UsdPreviewSurface (SimReady menulis DUAL —
     UsdPreviewSurface + MDL OmniPBR; kita pakai yang portabel).
     - diffuseColor  → baseColorTexture (PNG sRGB, di-downscale)
     - normal        → normalTexture
     - roughness/metalness → metallicRoughnessTexture (packing ORM SimReady
       persis konvensi glTF: G=roughness, B=metallic)
     - occlusion     → occlusionTexture (ORM juga)
     - emissiveColor → emissiveFactor/Texture
  4. Tulis GLB (JSON + BIN, tekstur ter-embed) + model.glb.report.json.

Konvensi koordinat: USD dan glTF sama-sama Y-up, RH, meter — points langsung.
UV: USD st origin bawah-kiri, glTF atas-kiri → v' = 1 - v (konvensi exporter
Blender; diverifikasi visual lewat screenshot).
"""

import json
import os
import struct
from quantize_glb import quantize_glb
import sys
from collections import OrderedDict

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade

MAX_TEX = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
MAX_TRIS = int(sys.argv[4]) if len(sys.argv) > 4 else 50000


def decimate(positions: np.ndarray, normals: np.ndarray, uvs: np.ndarray | None,
             tris: np.ndarray, target_tris: int):
    """quadric edge-collapse UV-preserving via pymeshlab (jalan di python 3.12).

    Mesh di-unweld dulu (per-wedge vertex) supaya UV seam tidak jadi satu vertex,
    lalu di-decimate, dan di-weld ulang untuk GLB.
    return (positions, normals, uvs, tris) hasil weld."""
    if len(tris) <= target_tris:
        return positions, normals, uvs, tris
    try:
        import pymeshlab
    except ImportError:
        print("  (pymeshlab tidak tersedia — lewati decimation)")
        return positions, normals, uvs, tris

    # mesh raksasa (>400k tris): pass WELDED (hemat memori ~5×; distorsi hanya
    # di UV seam, tertutup grade VHS malam). mesh sedang: unwelded per-wedge.
    welded = len(tris) > 400_000
    if welded:
        kwargs = dict(vertex_matrix=positions.astype(np.float64), face_matrix=tris.astype(np.int32),
                      v_normals_matrix=normals.astype(np.float64))
        if uvs is not None:
            kwargs["v_tex_coords_matrix"] = uvs.astype(np.float64)
        ms = pymeshlab.MeshSet()
        ms.add_mesh(pymeshlab.Mesh(**kwargs), "m")
        ms.apply_filter(
            "meshing_decimation_quadric_edge_collapse",
            targetfacenum=int(target_tris),
            preservenormal=True,
            qualitythr=0.9,
        )
        out = ms.current_mesh()
        opos = out.vertex_matrix()
        onrm = out.vertex_normal_matrix()
        ouv = out.vertex_tex_coord_matrix() if uvs is not None else None
        oface = out.face_matrix().astype(np.uint32)
        if len(oface) == 0:
            return positions, normals, uvs, tris
        used = np.unique(oface.reshape(-1))
        remap = np.full(len(opos), 0xFFFFFFFF, dtype=np.uint32)
        remap[used] = np.arange(len(used))
        print(f"  decimate (welded): {len(tris)} → {len(oface)} tris")
        return (opos[used], onrm[used],
                ouv[used] if ouv is not None else None,
                remap[oface].reshape(-1, 3))

    # --- unweld: satu vertex per wedge ---
    flat = tris.reshape(-1)
    wpos = positions[flat].astype(np.float64)
    wnrm = normals[flat].astype(np.float64)
    wuv = uvs[flat].astype(np.float64) if uvs is not None else None
    wface = np.arange(len(flat), dtype=np.int32).reshape(-1, 3)

    kwargs = dict(vertex_matrix=wpos, face_matrix=wface, v_normals_matrix=wnrm)
    if wuv is not None:
        kwargs["v_tex_coords_matrix"] = wuv
    ms = pymeshlab.MeshSet()
    ms.add_mesh(pymeshlab.Mesh(**kwargs), "m")
    ms.apply_filter(
        "meshing_decimation_quadric_edge_collapse",
        targetfacenum=int(target_tris),
        preservenormal=True,
        qualitythr=0.9,
    )
    out = ms.current_mesh()
    opos = out.vertex_matrix()
    onrm = out.vertex_normal_matrix()
    ouv = out.vertex_tex_coord_matrix() if wuv is not None else None
    oface = out.face_matrix().astype(np.uint32)
    if len(oface) == 0:
        return positions, normals, uvs, tris

    # --- weld ulang: key = posisi+normal+uv (dibulatkan) ---
    parts = [opos, onrm] + ([ouv] if ouv is not None else [])
    key = np.round(np.hstack(parts), 5)
    _, uniq_idx, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    final_tris = inverse[oface.reshape(-1)].reshape(-1, 3).astype(np.uint32)
    print(f"  decimate: {len(tris)} → {len(final_tris)} tris (weld {len(opos)} → {len(uniq_idx)})")
    return (
        opos[uniq_idx].astype(np.float64),
        onrm[uniq_idx].astype(np.float64),
        ouv[uniq_idx].astype(np.float64) if ouv is not None else None,
        final_tris,
    )

# ---------------------------------------------------------------- GLB builder


class Glb:
    def __init__(self):
        self.bin_chunks = []           # list[bytes]
        self.views = []                # glTF bufferViews
        self.accessors = []            # glTF accessors
        self.images = []               # glTF images (embedded bufferView)
        self.samplers = []
        self.textures = []
        self.materials = []
        self.meshes = []
        self.nodes = []

    def add_view(self, data: bytes, target=None) -> int:
        cur = self.bin_chunks_sum()
        pad = (4 - cur % 4) % 4
        if pad:
            self.bin_chunks.append(b"\x00" * pad)
        off = self.bin_chunks_sum()
        self.bin_chunks.append(bytes(data))
        view = {"buffer": 0, "byteOffset": off, "byteLength": len(data)}
        if target is not None:
            view["target"] = target
        self.views.append(view)
        return len(self.views) - 1

    def bin_chunks_sum(self) -> int:
        return sum(len(c) for c in self.bin_chunks)

    def add_accessor(self, view: int, comp_type: int, count: int, atype: str, minmax=None) -> int:
        acc = {"bufferView": view, "componentType": comp_type, "count": count, "type": atype}
        if minmax is not None:
            acc["min"] = minmax[0]
            acc["max"] = minmax[1]
        self.accessors.append(acc)
        return len(self.accessors) - 1

    def add_png(self, path: str, srgb_hint: bool) -> int | None:
        """tekstur ter-embed sebagai WebP q85 (6–8× lebih kecil dari PNG);
        GLTFLoader membaca EXT_texture_webp."""
        if path is None or not os.path.exists(path):
            return None
        img = Image.open(path)
        img.thumbnail((MAX_TEX, MAX_TEX), Image.LANCZOS)
        if img.mode in ("P", "LA"):
            img = img.convert("RGBA")
        import io
        buf = io.BytesIO()
        img.save(buf, "WEBP", quality=85)
        view = self.add_view(buf.getvalue())
        self.images.append({
            "bufferView": view, "mimeType": "image/webp",
            "extensions": {"EXT_texture_webp": {"source": len(self.images)}},
        })
        self.samplers.append({"wrapS": 10497, "wrapT": 10497, "magFilter": 10247, "minFilter": 10247})
        self.textures.append({"sampler": len(self.samplers) - 1, "source": len(self.images) - 1})
        return len(self.textures) - 1

    def write(self, path: str, report: dict):
        gltf = {
            "asset": {"version": "2.0", "generator": "ojek-horror simready_usd2glb"},
            "extensionsUsed": ["EXT_texture_webp"],
            "scene": 0,
            "scenes": [{"nodes": list(range(len(self.nodes)))}],
            "nodes": self.nodes,
            "meshes": self.meshes,
            "materials": self.materials,
            "textures": self.textures,
            "images": self.images,
            "samplers": self.samplers,
            "accessors": self.accessors,
            "bufferViews": self.views,
            "buffers": [{"byteLength": self.bin_chunks_sum()}],
        }
        json_data = json.dumps(gltf, separators=(",", ":")).encode()
        json_data += b" " * ((4 - len(json_data) % 4) % 4)
        bin_data = b"".join(self.bin_chunks)
        bin_data += b"\x00" * ((4 - len(bin_data) % 4) % 4)
        total = 12 + 8 + len(json_data) + 8 + len(bin_data)
        data = (struct.pack("<4sII", b"glTF", 2, total)
                + struct.pack("<I4s", len(json_data), b"JSON") + json_data
                + struct.pack("<I4s", len(bin_data), b"BIN\0") + bin_data)
        packed = quantize_glb(data)
        with open(path, "wb") as f:
            f.write(packed)
        report["glb_bytes"] = len(packed)
        with open(os.path.splitext(path)[0] + ".report.json", "w") as f:
            json.dump(report, f, indent=2)


COMP_FLOAT, COMP_VEC3, COMP_VEC2, COMP_SCALAR = 5126, 5126, 5126, 5123
# glTF componentType codes: FLOAT=5126, UNSIGNED_INT=5125, UNSIGNED_SHORT=5123

TYPE_N = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def pack_view(glb: Glb, arr: np.ndarray) -> tuple[int, int]:
    """pack numpy float32/uint32 array → (bufferView, byteLength)"""
    if arr.dtype == np.uint32:
        view = glb.add_view(arr.tobytes(), 34963)  # ELEMENT_ARRAY_BUFFER
        return view, 5125
    view = glb.add_view(arr.astype(np.float32).tobytes(), 34962)  # ARRAY_BUFFER
    return view, 5126


# ---------------------------------------------------------------- USD helpers


def load_stage(root: str) -> Usd.Stage:
    stage = Usd.Stage.Open(root, Usd.Stage.LoadAll)
    if not stage:
        raise SystemExit(f"tidak bisa membuka stage {root}")
    return stage


def get_uv(mesh: UsdGeom.Mesh):
    """return (values, interpolation, indices) primvar 'st'/'uv' — indices untuk indexed primvar"""
    pv_api = UsdGeom.PrimvarsAPI(mesh.GetPrim())
    for name in ("st", "uv"):
        pv = pv_api.GetPrimvar(name)
        if pv and pv.IsDefined():
            vals = pv.Get()
            if vals is not None and len(vals) > 0:
                idx = pv.GetIndices()
                idx_arr = np.array([int(i) for i in idx], dtype=np.int64) if idx is not None and len(idx) > 0 else None
                return (
                    np.array([[v[0], v[1]] for v in vals], dtype=np.float64),
                    pv.GetInterpolation(),
                    idx_arr,
                )
    return None, None, None


def get_normals(mesh: UsdGeom.Mesh):
    vals = mesh.GetNormalsAttr().Get()
    interp = str(mesh.GetNormalsInterpolation())
    if vals is None or len(vals) == 0:
        return None, None
    return np.array([[v[0], v[1], v[2]] for v in vals], dtype=np.float64), interp


def world_matrix(prim) -> np.ndarray:
    """Gf.Matrix4d row-major (baris vektor: p_row @ M) → numpy 4x4 yang sama"""
    m = UsdGeom.Imageable(prim).ComputeLocalToWorldTransform(Usd.TimeCode.Default())
    return np.array([[m[i][j] for j in range(4)] for i in range(4)], dtype=np.float64)


def xform_points(points: np.ndarray, m: np.ndarray) -> np.ndarray:
    homo = np.hstack([points, np.ones((len(points), 1))])
    out = homo @ m
    return out[:, :3]


def xform_normals(normals: np.ndarray, m: np.ndarray) -> np.ndarray:
    rot = m[:3, :3]
    n = normals @ rot
    lens = np.linalg.norm(n, axis=1, keepdims=True)
    return n / np.maximum(lens, 1e-9)


def primvis_visible(prim) -> bool:
    vis = UsdGeom.Imageable(prim).ComputeVisibility()
    return vis != UsdGeom.Tokens.invisible


def purpose_ok(prim) -> bool:
    purpose = UsdGeom.Imageable(prim).ComputePurpose()
    return purpose in (UsdGeom.Tokens.default_, UsdGeom.Tokens.render)


# --------------------------------------------------------------- material net


class TexRef:
    """referensi tekstur + channel output ('rgb'|'r'|'g'|'b'|'a')"""

    def __init__(self, path, channel="rgb", srgb=False):
        self.path = path
        self.channel = channel
        self.srgb = srgb


def first_source(srcs):
    """kompatibilitas lintas versi usd-core: GetConnectedSources bisa mengembalikan
    list flat atau pasangan (list, bool fullyContained)."""
    if isinstance(srcs, tuple) and len(srcs) == 2 and isinstance(srcs[1], bool):
        return srcs[0][0] if srcs[0] else None
    if isinstance(srcs, list) and srcs:
        first = srcs[0]
        if isinstance(first, list):  # list bersarang
            return first[0] if first else None
        return first
    return None


def first_sources(srcs):
    """normalisasi hasil GetConnectedSources lintas versi: kembalikan list source info."""
    if isinstance(srcs, tuple) and len(srcs) >= 1:
        return list(srcs[0] or [])
    if isinstance(srcs, list):
        return srcs
    return []


def src_parts(src):
    """ConnectionSourceInfo → (prim, output_name); kompatibel beberapa versi."""
    conn = getattr(src, "source", None)
    if conn is not None:
        try:
            return conn.GetPrim(), str(getattr(src, "sourceName", "") or "")
        except Exception:
            pass
    return getattr(src, "sourcePrim", None), str(getattr(src, "sourceName", "") or "")


def resolve_texture(shader: UsdShade.Shader, input_name: str) -> tuple[TexRef | None, np.ndarray | None]:
    """ikuti koneksi input → UsdUVTexture. return (TexRef, fallback_color)"""
    inp = shader.GetInput(input_name)
    if not inp:
        return None, None
    fallback = None
    fv = inp.Get()
    if fv is not None:
        try:
            if isinstance(fv, Gf.Vec3f):
                fallback = np.array([fv[0], fv[1], fv[2]], dtype=np.float64)
            elif isinstance(fv, (float, int)):
                fallback = np.array([float(fv)], dtype=np.float64)
            elif isinstance(fv, Gf.Vec4f):
                fallback = np.array([fv[0], fv[1], fv[2], fv[3]], dtype=np.float64)
        except Exception:
            fallback = None
    try:
        srcs = inp.GetConnectedSources()
    except Exception:
        return None, fallback
    lst = first_sources(srcs)
    if not lst:
        return None, fallback
    return _walk_texture(lst[0], fallback)


def _walk_texture(source, fallback):
    """source: ConnectionSourceInfo (attr .source ConnectableAPI / .sourceName)"""
    src_prim, out_name = src_parts(source)
    if src_prim is None:
        return None, fallback
    tex_shader = UsdShade.Shader(src_prim)
    if not tex_shader:
        return None, fallback
    tid = tex_shader.GetIdAttr().Get() or ""
    if str(tid) != "UsdUVTexture":
        # node menengah (mis. UsdTransform2d) — telusuri upstream-nya
        upstream = tex_shader.GetInput("in")
        if upstream:
            try:
                up = first_sources(upstream.GetConnectedSources())
                if up:
                    return _walk_texture(up[0], fallback)
            except Exception:
                pass
        return None, fallback
    file_attr = tex_shader.GetInput("file")
    if not file_attr or file_attr.Get() is None:
        return None, fallback
    # AssetPath dirender "@../Textures/x.png@" — buang pembatas @
    fval = str(file_attr.Get()).strip("@").strip("'\"")
    stage = src_prim.GetStage()
    resolved = None
    # resolve relatif ke SEMUA layer berkontribusi — materials.usda masuk via
    # payload/reference sehingga TIDAK ada di GetLayerStack
    try:
        layers = list(stage.GetUsedLayers())
    except Exception:
        layers = list(stage.GetLayerStack())
    for layer in layers:
        try:
            cand = layer.ComputeAbsolutePath(fval)
        except Exception:
            continue
        if cand and os.path.exists(cand):
            resolved = cand
            break
    if not resolved:
        # fallback: tata letak SimReady deterministik — <root_dir>/../<fval>
        root_layer = stage.GetRootLayer().realPath
        if root_layer:
            cand = os.path.normpath(os.path.join(root_layer, "..", fval))
            if os.path.exists(cand):
                resolved = cand
    if not resolved:
        return None, fallback
    channel = out_name if out_name in ("rgb", "r", "g", "b", "a") else "rgb"
    csp = tex_shader.GetInput("sourceColorSpace")
    srgb = bool(csp and csp.Get() is not None and str(csp.Get()) == "sRGB")
    return TexRef(resolved, channel, srgb), fallback


def build_gltf_material(glb: Glb, mat: UsdShade.Material, cache: dict, report: dict) -> int | None:
    if mat.GetPath().pathString in cache:
        return cache[mat.GetPath().pathString]
    out = mat.GetSurfaceOutput()
    if not out:
        return None
    try:
        srcs = out.GetConnectedSources()
    except Exception:
        return None
    lst = first_sources(srcs)
    if not lst:
        return None
    src_prim, _ = src_parts(lst[0])
    if src_prim is None or not src_prim.IsValid():
        return None
    shader = UsdShade.Shader(src_prim)
    if not shader or (shader.GetIdAttr().Get() or "") != "UsdPreviewSurface":
        return None

    diff, diff_fb = resolve_texture(shader, "diffuseColor")
    nor, _ = resolve_texture(shader, "normal")
    rough, rough_fb = resolve_texture(shader, "roughness")
    metal, metal_fb = resolve_texture(shader, "metallic")
    emis, emis_fb = resolve_texture(shader, "emissiveColor")
    occ, _ = resolve_texture(shader, "occlusion")

    m = {"name": mat.GetPath().pathString.split("/")[-1]}
    pbr = {}

    # baseColor
    base_col = diff_fb if diff_fb is not None else np.array([0.8, 0.8, 0.8])
    alpha = 1.0
    opac, opac_fb = resolve_texture(shader, "opacity")
    if opac is None and opac_fb is not None and len(opac_fb) == 1:
        alpha = float(np.clip(opac_fb[0], 0.0, 1.0))
    if diff is not None and diff.channel in ("rgb", "a"):
        t = glb.add_png(diff.path, srgb_hint=True)
        if t is not None:
            pbr["baseColorTexture"] = {"index": t}
            report["textures"].add(os.path.basename(diff.path))
            if diff.channel == "a":
                alpha = 1.0
    pbr["baseColorFactor"] = [float(base_col[0]), float(base_col[1]), float(base_col[2]), alpha]

    # roughness / metallic → ORM texture bila keduanya dari file yang sama (ORM)
    if rough is not None and metal is not None and rough.path == metal.path and rough.channel == "g" and metal.channel == "b":
        t = glb.add_png(rough.path, srgb_hint=False)
        if t is not None:
            pbr["metallicRoughnessTexture"] = {"index": t}
            pbr["metallicFactor"] = 1.0
            pbr["roughnessFactor"] = 1.0
            report["textures"].add(os.path.basename(rough.path))
    else:
        pbr["roughnessFactor"] = float(np.clip(rough_fb[0] if rough_fb is not None and len(rough_fb) == 1 else 0.9, 0.04, 1.0))
        pbr["metallicFactor"] = float(np.clip(metal_fb[0] if metal_fb is not None and len(metal_fb) == 1 else 0.0, 0.0, 1.0))

    if nor is not None:
        t = glb.add_png(nor.path, srgb_hint=False)
        if t is not None:
            m["normalTexture"] = {"index": t, "scale": 1.0}
            report["textures"].add(os.path.basename(nor.path))
    if occ is not None:
        t = glb.add_png(occ.path, srgb_hint=False)
        if t is not None:
            m["occlusionTexture"] = {"index": t, "strength": 1.0}
    if emis is not None:
        t = glb.add_png(emis.path, srgb_hint=True)
        if t is not None:
            m["emissiveTexture"] = {"index": t}
            m["emissiveFactor"] = [1.0, 1.0, 1.0]
            report["textures"].add(os.path.basename(emis.path))
        elif emis_fb is not None and len(emis_fb) == 3 and float(np.max(emis_fb)) > 0.01:
            m["emissiveFactor"] = [float(x) for x in np.clip(emis_fb, 0.0, 1.0)]
    if alpha < 1.0:
        m["alphaMode"] = "BLEND"

    m["pbrMetallicRoughness"] = pbr
    glb.materials.append(m)
    idx = len(glb.materials) - 1
    cache[mat.GetPath().pathString] = idx
    return idx


# ------------------------------------------------------------------- extract


def bound_material(prim):
    try:
        api = UsdShade.MaterialBindingAPI(prim)
        res = api.ComputeBoundMaterial()
        if isinstance(res, tuple):
            return res[0]
        return res
    except Exception:
        return None


def mesh_triangles(mesh: UsdGeom.Mesh, subset=None):
    """return (tri list per subset) — subset: UsdGeom.Subset atau None"""
    counts = np.array(mesh.GetFaceVertexCountsAttr().Get(), dtype=np.int64)
    idx = np.array(mesh.GetFaceVertexIndicesAttr().Get(), dtype=np.int64)
    tris = []
    start = 0
    for c in counts:
        for k in range(1, c - 1):
            tris.append((idx[start], idx[start + k], idx[start + k + 1]))
        start += c
    if subset is None:
        return tris
    try:
        elem_attr = UsdGeom.Subset(subset).GetPrim().GetAttribute("elementIndices")
        elem_val = elem_attr.Get() if elem_attr else None
        if elem_val is None:
            return tris  # subset tanpa elementIndices → perlakukan sebagai semua
        elem = np.array(elem_val, dtype=np.int64)
    except Exception:
        return tris
    elem_set = set(elem.tolist())
    out = []
    # tri ke face index: bangun ulang mapping face → tri
    tri_face = []
    start = 0
    for fi, c in enumerate(counts):
        for _ in range(max(c - 2, 0)):
            tri_face.append(fi)
        start += c
    for t, fi in enumerate(tri_face):
        if fi in elem_set:
            out.append(tris[t])
    return out


def extract_mesh(glb: Glb, prim, mat_cache: dict, report: dict, collected: list) -> bool:
    mesh = UsdGeom.Mesh(prim)
    pts_attr = mesh.GetPointsAttr().Get()
    if pts_attr is None or len(pts_attr) == 0:
        return False
    points = np.array([[v[0], v[1], v[2]] for v in pts_attr], dtype=np.float64)
    m = world_matrix(prim)
    points = xform_points(points, m)
    uvs, uv_interp, uv_indices = get_uv(mesh)
    normals, n_interp = get_normals(mesh)
    if normals is None:
        # hitung smooth vertex normals dari face
        counts = np.array(mesh.GetFaceVertexCountsAttr().Get(), dtype=np.int64)
        idx = np.array(mesh.GetFaceVertexIndicesAttr().Get(), dtype=np.int64)
        normals = np.zeros_like(points)
        start = 0
        for c in counts:
            for k in range(1, c - 1):
                a, b, c3 = points[idx[start]], points[idx[start + k]], points[idx[start + k + 1]]
                fn = np.cross(b - a, c3 - a)
                normals[idx[start]] += fn
                normals[idx[start + k]] += fn
                normals[idx[start + k + 1]] += fn
            start += c
        lens = np.linalg.norm(normals, axis=1, keepdims=True)
        normals = normals / np.maximum(lens, 1e-9)
        n_interp = "vertex"

    def corner_values(vals, interp, indices=None):
        """expand value array ke per-corner tri-kiri (panjang == 3×jumlah tri)"""
        if vals is None:
            return None
        if indices is not None:
            vals = vals[indices]
        if interp == "vertex":
            return vals[fvi]
        if interp == "constant":
            return np.repeat(vals[:1], len(fvi), axis=0)
        if interp == "faceVarying":
            if len(vals) == len(fvi):
                return vals  # sudah per-corner, sejajar fvi
            # per-face faceVarying (quad/ngon): fan expansion pakai start per face
            counts = np.array(mesh.GetFaceVertexCountsAttr().Get(), dtype=np.int64)
            if len(vals) == int(counts.sum()):
                out = []
                start = 0
                for c in counts:
                    for k in range(1, c - 1):
                        out.append(vals[start])
                        out.append(vals[start + k])
                        out.append(vals[start + k + 1])
                    start += c
                return np.array(out, dtype=vals.dtype)
        return None

    fvi = np.array(mesh.GetFaceVertexIndicesAttr().Get(), dtype=np.int64)
    if uvs is not None:
        uvs_c = corner_values(uvs, uv_interp, uv_indices)
        if uvs_c is not None and len(uvs_c) == len(fvi):
            uvs_c = uvs_c.copy()
            uvs_c[:, 1] = 1.0 - uvs_c[:, 1]  # USD bottom-left → glTF top-left
        else:
            uvs_c = None
    else:
        uvs_c = None
    normals_c = corner_values(normals, n_interp)
    if normals_c is None or len(normals_c) != len(fvi):
        # fallback: vertex interp via fvi
        normals_c = normals[fvi]

    subsets = [c for c in prim.GetChildren() if c.IsA(UsdGeom.Subset) and primvis_visible(c)]
    all_tris = mesh_triangles(mesh)
    # subset bisa OVERLAP (material variant, bukan partisi) — satu face hanya milik
    # subset pertama yang mengklaimnya, agar mesh tidak dirender berlapis
    face_owner = {}
    mat_tris = OrderedDict()
    if subsets:
        for s in subsets:
            mat = bound_material(s.GetPrim())
            if mat is None:
                continue
            elem_attr = UsdGeom.Subset(s).GetPrim().GetAttribute("elementIndices")
            elem_val = elem_attr.Get() if elem_attr else None
            if elem_val is None:
                continue
            elem_set = set(int(i) for i in elem_val)
            key = mat.GetPath().pathString
            entry = mat_tris.get(key)
            if entry is None:
                entry = {"mat": mat, "tris": []}
                mat_tris[key] = entry
            for fi, t in enumerate(all_tris):
                if fi in elem_set and fi not in face_owner:
                    face_owner[fi] = key
                    entry["tris"].append(t)
        mat_tris = OrderedDict((k, v) for k, v in mat_tris.items() if v["tris"])
    if not mat_tris:
        mat = bound_material(prim)
        mat_tris = {"all": {"mat": mat, "tris": all_tris}}
    if not mat_tris:
        mat_tris = {"none": {"mat": None, "tris": all_tris}}

    total_mesh_tris = max(len(all_tris), 1)
    mesh_name = prim.GetPath().pathString.split("/")[-1]
    for key, entry in mat_tris.items():
        tris = entry["tris"]
        if not tris:
            continue
        tris = np.array(tris, dtype=np.uint32)
        used = np.unique(tris.reshape(-1))
        remap = np.full(len(points) + len(fvi), 0xFFFFFFFF, dtype=np.uint32)
        remap[used] = np.arange(len(used))
        local_tris = remap[tris.reshape(-1)].reshape(-1, 3)
        lp = points[used]
        ln = normals_c[used]
        lu = uvs_c[used] if uvs_c is not None else None

        collected.append({
            "mesh": mesh_name, "key": key, "mat": entry["mat"],
            "lp": lp, "ln": ln, "lu": lu, "tris": local_tris.astype(np.uint32),
        })
        report["tris"] += int(local_tris.size // 3)
    return True


def point_instancer_fallback(prim, report):
    report["skipped_instancers"] += 1


def main():
    root, out_glb = sys.argv[1], sys.argv[2]
    stage = load_stage(root)
    glb = Glb()
    mat_cache = {}
    collected = []
    report = {"meshes": 0, "tris": 0, "textures": set(), "skipped_instancers": 0, "source": os.path.basename(root)}
    seen_paths = set()
    for prim in stage.Traverse(Usd.TraverseInstanceProxies()):
        if not primvis_visible(prim) or not purpose_ok(prim):
            continue
        if prim.IsA(UsdGeom.Mesh):
            # instance proxies mem-yield prototype yang sama berkali-kali — ambil sekali
            key = str(prim.GetPath())
            if key in seen_paths:
                continue
            seen_paths.add(key)
            extract_mesh(glb, prim, mat_cache, report, collected)
        elif prim.IsA(UsdGeom.PointInstancer):
            point_instancer_fallback(prim, report)

    # budget tri GLOBAL: decimate proporsional sampai total ≈ MAX_TRIS
    total = sum(len(p["tris"]) for p in collected)
    if total > MAX_TRIS and total > 0:
        scale = MAX_TRIS / total
        for p in collected:
            tgt = max(int(len(p["tris"]) * scale), 1200)
            if len(p["tris"]) > tgt:
                before = len(p["tris"])
                p["lp"], p["ln"], p["lu"], p["tris"] = decimate(
                    p["lp"], p["ln"], p["lu"], p["tris"], tgt)
                report["decimated"] = report.get("decimated", 0) + 1
                print(f"  decimate {p['mesh']}[{p['key'].split('/')[-1]}]: {before} → {len(p['tris'])} tris")
        report["tris"] = sum(len(p["tris"]) for p in collected)

    # pack per mesh name (urut traversal)
    by_mesh = OrderedDict()
    for p in collected:
        by_mesh.setdefault(p["mesh"], []).append(p)
    for mesh_name, plist in by_mesh.items():
        primitives = []
        for p in plist:
            lp, ln, lu, local_tris = p["lp"], p["ln"], p["lu"], p["tris"]
            pos_view, pos_ct = pack_view(glb, lp)
            pos_acc = glb.add_accessor(pos_view, pos_ct, len(lp), "VEC3",
                                       [[float(x) for x in lp.min(axis=0)], [float(x) for x in lp.max(axis=0)]])
            nrm_view, nrm_ct = pack_view(glb, ln)
            nrm_acc = glb.add_accessor(nrm_view, nrm_ct, len(ln), "VEC3")
            idx_view, idx_ct = pack_view(glb, local_tris)
            idx_acc = glb.add_accessor(idx_view, idx_ct, local_tris.size, "SCALAR")
            prim_entry = {"indices": idx_acc, "material": 0, "mode": 4}
            attrs = {"POSITION": pos_acc, "NORMAL": nrm_acc}
            if lu is not None:
                uv_view, uv_ct = pack_view(glb, lu)
                uv_acc = glb.add_accessor(uv_view, uv_ct, len(lu), "VEC2")
                attrs["TEXCOORD_0"] = uv_acc
            prim_entry["attributes"] = attrs
            mi = build_gltf_material(glb, p["mat"], mat_cache, report) if p["mat"] else None
            prim_entry["material"] = mi if mi is not None else 0
            primitives.append(prim_entry)
        glb.meshes.append({"primitives": primitives, "name": mesh_name})
        glb.nodes.append({"mesh": len(glb.meshes) - 1, "name": mesh_name})
        report["meshes"] += 1
    report["textures"] = sorted(report["textures"])
    if not glb.meshes:
        raise SystemExit("tidak ada mesh terekstrak")
    glb.write(out_glb, report)
    print(f"ok: {report['meshes']} mesh, {report['tris']} tris, {len(report['textures'])} tekstur → {out_glb}")


if __name__ == "__main__":
    main()
