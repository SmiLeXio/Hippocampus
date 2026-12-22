#!/usr/bin/env python3
"""校验「分层素体法」拆出来的透明图层，并可选做叠合预览。

用法（Windows 下路径用盘符写法，例如 E:/...）：

    python tools/character-layers/verify_layers.py \
        --layers src/modules/character/layers \
        --reference E:/tools/img2-work/reference.png \
        --compose E:/tools/char-layers/preview.png

做的事情：
  1. 每层：画布尺寸是否一致、alpha 覆盖率、有效 bbox（alpha > 16）。
  2. 给了 --reference 且给了 --compose 时：把图层按 stackOrder 叠合后与参考图比
     色差，并在 ±8px 内搜索最优整体平移（对齐良好的叠合应在 (0,0) 附近误差最小，
     |dx|,|dy| <= 1 视为通过）。
     注意：下层可以延伸到上层衣服底下（例如 T 恤在开衫里面还有一部分），所以只能
     比较叠合结果，不能拿单层颜色去对成品参考图。
  3. 给了 --compose 时：按 manifest.stackOrder 叠合，输出预览 PNG（叠在灰青底上）。
  4. --write-manifest 把计算出来的 bbox / alphaPct 写回 manifest.json。

依赖：Pillow、numpy（只在拆层/校验环节用，应用运行时不需要）。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

try:
    import numpy as np
    from PIL import Image
except ImportError as exc:  # pragma: no cover
    sys.exit("需要 Pillow 和 numpy：pip install pillow numpy (%s)" % exc)

ALPHA_MIN = 16


def load_rgba(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGBA")).astype(np.float32)


def layer_stats(arr: np.ndarray) -> dict:
    a = arr[..., 3]
    ys, xs = np.where(a > ALPHA_MIN)
    bbox = [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())] if len(xs) else None
    return {
        "alphaPct": round(float((a > ALPHA_MIN).mean() * 100), 2),
        "bbox": bbox,
    }


def composite_error(comp: np.ndarray, ref: np.ndarray) -> tuple[float, int, int]:
    """Mean absolute colour error between the stacked composite and the reference,
    over the reference's foreground, plus the global shift (dx, dy) in ±8 px that
    minimises the error."""
    h, w = ref.shape[:2]
    border = np.concatenate(
        [ref[:8].reshape(-1, 3), ref[-8:].reshape(-1, 3), ref[:, :8].reshape(-1, 3), ref[:, -8:].reshape(-1, 3)]
    )
    bg = np.median(border, axis=0)
    fg = np.abs(ref - bg).sum(axis=2) > 60

    best = (float("inf"), 0, 0)
    for dy in range(-8, 9):
        for dx in range(-8, 9):
            ys = slice(max(0, dy), min(h, h + dy))
            xs = slice(max(0, dx), min(w, w + dx))
            yc = slice(max(0, -dy), min(h, h - dy))
            xc = slice(max(0, -dx), min(w, w - dx))
            m = fg[ys, xs]
            if int(m.sum()) == 0:
                continue
            d = float(np.abs(ref[ys, xs][m] - comp[yc, xc][m]).mean())
            if d < best[0]:
                best = (d, dx, dy)
    return best


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--layers", required=True, help="layers 目录（含 manifest.json）")
    ap.add_argument("--reference", help="原始带背景参考图，用于叠合对齐校验")
    ap.add_argument("--compose", help="叠合预览输出路径")
    ap.add_argument("--write-manifest", action="store_true")
    args = ap.parse_args()

    root = Path(args.layers)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    order = manifest["stackOrder"]
    canvas = tuple(manifest["canvas"])  # (w, h)

    ref = None
    if args.reference:
        ref = np.asarray(Image.open(args.reference).convert("RGB")).astype(np.float32)
        if (ref.shape[1], ref.shape[0]) != canvas:
            print(f"! 参考图尺寸 {ref.shape[1]}x{ref.shape[0]} != 图层画布 {canvas[0]}x{canvas[1]}（对齐检查仍会运行）")

    ok_all = True
    for name in order:
        meta = manifest["layers"][name]
        arr = load_rgba(root / meta["file"])
        size_ok = (arr.shape[1], arr.shape[0]) == canvas
        st = layer_stats(arr)
        print(
            f"{name:9s} size={arr.shape[1]}x{arr.shape[0]} {'OK' if size_ok else '尺寸不一致!'} "
            f"alpha={st['alphaPct']:5.2f}% bbox={st['bbox']}"
        )
        if not size_ok:
            ok_all = False
        if args.write_manifest:
            meta["bbox"] = st["bbox"]
            meta["alphaPct"] = st["alphaPct"]

    if args.compose:
        comp_img = Image.new("RGBA", canvas, (120, 155, 158, 255))
        for name in order:
            comp_img = Image.alpha_composite(comp_img, Image.open(root / manifest["layers"][name]["file"]).convert("RGBA"))
        Path(args.compose).parent.mkdir(parents=True, exist_ok=True)
        comp_img.convert("RGB").save(args.compose)
        print(f"叠合预览已写入 {args.compose}")
        if ref is not None:
            comp_arr = np.asarray(comp_img.convert("RGB")).astype(np.float32)
            err, dx, dy = composite_error(comp_arr, ref)
            aligned = abs(dx) <= 1 and abs(dy) <= 1
            ok_all = ok_all and aligned
            print(f"叠合 vs 参考：最小误差={err:.1f}/255 @ shift=({dx:+d},{dy:+d}) {'对齐✓' if aligned else '偏移偏大!'}")

    if args.write_manifest:
        (root / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        print("manifest.json 已更新 bbox / alphaPct")

    return 0 if ok_all else 1


if __name__ == "__main__":
    raise SystemExit(main())
