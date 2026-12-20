"""
Headless Blender → GLB export TEMPLATE (#120).

Usage (from packages/web-3d):

    blender -b path/to/piece.blend -P scripts/assets/export_blend.py -- --out assets-src/props/piece.glb

For future hand-made pieces. Today every 3D model is generated in code (src/render), so nothing calls this yet.

Conventions the renderer expects:
  * 1 Blender unit = 1 metre, +Y up (the glTF exporter converts from Blender's +Z up), models stand on y = 0.
  * No per-model textures: colour every face from the shared palette atlas (src/render/palette.ts, a 16x16 grid —
    cell index i = row*16 + col; UV = ((col+0.5)/16, (row+0.5)/16)). `gltf-transform palette` also merges flat colours.
  * Apply all transforms, one material (the palette), no modifiers left unapplied, tris only is fine.
"""
import argparse
import sys

import bpy  # type: ignore  # only available inside Blender


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, help="output .glb path")
    parser.add_argument("--selected", action="store_true", help="export only selected objects")
    return parser.parse_args(argv)


def main():
    args = parse_args()
    # Bake everything the renderer must not evaluate at runtime.
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        bpy.context.view_layer.objects.active = obj
        for mod in list(obj.modifiers):
            bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(
        filepath=args.out,
        export_format="GLB",
        use_selection=args.selected,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    print(f"exported {args.out}")


if __name__ == "__main__":
    main()
