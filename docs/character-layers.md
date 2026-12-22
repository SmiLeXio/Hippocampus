# 角色「分层素体法」制作流程

> 来源：推文里 ゆきち 用 Nano Banana 3 的「图层分解 + 原生透明背景」把立绘拆成像素对齐的透明图层（素体 / 发型 / 虹彩 / 服装 / 鞋 / 小物），再叠图换装、导出喂 3D。
> 我们这边没有原生图层分解，但同样的思路可以落地：**生图模型原生透明背景 + `alma image edit` 逐层拆层 → 校验对齐 → 3D 分层重建（素体 + 服装/配件层）→ 换装**。拆出来的图层既是 2D 素材，也是 3D 的分层参考。

## 目录

```
src/modules/character/layers/
├── 00_body.png          素体：无发、无眼镜、白色平角内裤、带脸、原姿势
├── 01_tee.png           米白圆领 T 恤
├── 02_pants.png         黑色修身束脚裤（腰带、卷边）
├── 03_cardigan.png      炭黑开衫（卷袖、贴袋、纽扣）
├── 04_shoes.png         黑白帆布鞋（白鞋头、白鞋带）
├── 05_glasses.png       圆框眼镜
├── 06_hair.png          黑色微卷短发
├── manifest.json        canvas（画布尺寸）、stackOrder（自下而上的叠放顺序）、每层 label / bbox
└── composite_preview.png  按 stackOrder 叠合的成品预览（对参考图）

tools/character-layers/verify_layers.py   图层尺寸 / alpha / 叠合对齐校验 + 叠合预览
```

所有图层共用同一个画布（941×1672）与同一姿势，**位置逐像素对齐**（叠合后偏移 0px）。

## 1. 拆层（生图模型）

主立绘：`E:/tools/img2-work/reference.png`（纯色灰青背景，全身、手插兜、头微歪）。

逐层调用 `alma image edit <参考图> "<prompt>"`，每个 prompt 都带上同一段「锁定画幅」前缀：

```
Layer extraction, pixel-aligned. Keep the EXACT same canvas size, framing, position,
scale and pose as this reference image. Output a PNG with transparent alpha background,
no shadow, no background. Do not recenter, do not zoom, do not move anything.
Remove everything except <这一层> ... Delete <其余所有东西>.
```

| 层 | 指令要点（接在前缀后面） |
|---|---|
| hair | keep only the black messy wavy HAIR (all strands and locks); delete face, glasses, eyes, body, clothes, background |
| glasses | keep only the round wire-frame GLASSES (both lenses, rims, bridge, temples); delete face, hair, body, clothes |
| tee | keep only the cream-white crew-neck T-SHIRT; delete cardigan, arms, hands, head, pants, shoes |
| cardigan | keep only the charcoal-black open OVERSHIRT / CARDIGAN (rolled sleeves, collar, buttons, chest pocket); delete tee, arms, hands, head, pants, shoes |
| pants | keep only the black slim-fit PANTS (trousers with belt and rolled cuffs); delete everything else |
| shoes | keep only the black-and-white CANVAS SNEAKERS (both shoes, white laces and toe caps); delete legs, pants |
| body（素体） | 保留同一个男生的裸肤素体：same head shape, same face (brown eyes, gentle smile, same eyebrows), same skin tone and same pose — but WITHOUT hair (smooth bald head), WITHOUT glasses, WITHOUT any clothing: wearing only simple plain white fitted boxer briefs; keep head, neck, torso, arms, hands, legs and feet at exactly the same positions |

实测（gpt-image-2.6-sunburst）：
- 每次输出都与参考同画布（941×1672）且同位置，不需要额外平移；
- 拆层大约每张 25–45 秒，7 层一轮约 3 分钟；
- 如果某层画布尺寸变了，用 PIL 缩放到画布再对齐，或换个说法重生；
- 素体层把「same face / bald / white briefs / same pose」都写死，效果最稳。

## 2. 校验与对齐

```sh
python tools/character-layers/verify_layers.py \
  --layers src/modules/character/layers \
  --reference E:/tools/img2-work/reference.png \
  --compose E:/tools/char-layers/preview.png
```

- 检查每层画布尺寸、alpha 覆盖率、有效 bbox（alpha>16，避免半透明描边把 bbox 撑大）；
- 按 `stackOrder` 叠合后与参考图比色差，并在 ±8px 内找最优整体平移：对齐良好时最优解在 `(0,0)`；
- 注意：**下层可以延伸到上层衣服底下**（T 恤在开衫里面还有一部分），所以不能拿单层颜色去比成品参考图，只能比叠合结果；
- 本次结果：7 层尺寸一致，叠合 vs 参考在 `shift=(0,0)` 误差最小（19.7/255），对齐 ✓。

## 3. 3D 分层重建

图层 PNG 只作为建模参考（运行时不加载图片），3D 仍然全部是程序化 Three.js + CanvasTexture：

- `src/modules/character/`（`createCharacterModel.ts` 等）导出 `createCharacterRig()`：
  - `LayerName`：`body | hair | glasses | tee | cardigan | pants | shoes`，每层一个独立 `THREE.Group`，可单独开关；
  - `setLayer(name, visible)`、`setOutfit(id)`、`setBulk({...})`（身高 / 体重 / 体脂驱动）、`update(dt)`、`dispose()`；
  - `OUTFIT_PRESETS`：
    - `cardigan`（开衫套装）= body + hair + glasses + tee + cardigan + pants + shoes
    - `base`（素体）= body + hair + glasses
- 读图层取色 / 量比例（头宽高、肩宽、胯宽、腿长、瞳距）让几何更贴近立绘；
- 对照验证：渲染「素体」对 `00_body.png`、渲染「开衫套装」对 `composite_preview.png`。
- 健康页 3D 面板上有「换装」chips（来自 `OUTFIT_PRESETS`），选择存在 `localStorage["hippo.outfit"]`。

## 4. 以后给素体加新衣服

1. **出层**：以主立绘为底 `alma image edit` 生成新衣服的透明图层（沿用上面的锁定画幅前缀 + 具体描述），同画幅、同姿势；
2. **校验**：放进 `layers/`，在 `manifest.json` 的 `stackOrder` 里放到合适位置（贴身的放下面、外搭放上面），跑一遍 `verify_layers.py` 确认叠合对齐；
3. **3D 层**：在 `createCharacterModel.ts` 里给新衣服加一个 `THREE.Group`（参考已有 tee / cardigan 的做法），把新名字加进 `LayerName`；
4. **预设**：在 `OUTFIT_PRESETS` 里加一套组合，例如 `{ id: "hoodie", label: "卫衣", layers: ["body","hair","glasses","hoodie","pants","shoes"] }`；
5. 健康页的换装 chips 会自动多出这一项（从 `OUTFIT_PRESETS` 渲染）。渲染截图与图层叠合图对照确认。

## 5. 2D 分层 →「2 渲染 3」（当前实现）

健康页的「我的身体」现在是 2D 分层立绘做的 2.5D 效果（`src/modules/Character2D.tsx` + `character2d.css`），不再用 Three.js 实时建模：

- 运行时素材：`src/assets/character/`（webp，941×1672，透明底）
  - `cardigan/` 7 层（body / tee / pants / cardigan / shoes / glasses / hair）
  - `hoodie/ suit/ winter/ summer/` 各 2 层（full + hair 前景层）
- 图层叠放顺序 = `OUTFITS[*].layers`（后→前）；每层带一个 `depth`（0 = 基底，越大越靠前）。
- “2 渲染 3”的四层叠加：
  1. **透视倾斜**：指针在舞台上移动 → 整张立绘 `rotateX/rotateY`（±9°/±13°），离开复位；
  2. **层间视差**：每层按 `depth` 做 `translate3d(x,y,z)` + 透视补偿缩放，头发 / 眼镜 / 外套相对身体错位；
  3. **动态高光**：径向高光跟着指针（`--mx/--my`）+ 斜向扫光（`soft-light`）；
  4. **氛围与动效**：随套装变化的 `--accent` 氛围光、2D 底座光环与接触阴影、呼吸缩放、头发轻摆、漂浮微粒。
- 数据联动：身高 → 纵向缩放（`scaleY`），BMI / 体脂 → 轻微横向 `scaleX`；`localStorage["hippo.outfit"]` 记住选中的套装。

## 6. 现有套装（`OUTFITS`）

| id | 名称 | 说明 | 层 |
|---|---|---|---|
| cardigan | 开衫日常 | 原参考立绘（T 恤 + 炭黑开衫 + 黑裤 + 帆布鞋 + 眼镜） | 7 层 |
| hoodie | 卫衣休闲 | 薄荷绿连帽卫衣 + 白 T 下摆 + 灰卫裤 + 米白老爹鞋 | full + hair |
| suit | 正装 | 藏青西装外套 + 白衬衫 + 炭灰西裤 + 棕色德比鞋 | full + hair |
| winter | 冬装 | 驼色大衣 + 米白高领 + 墨绿围巾 + 深灰裤 + 切尔西靴 | full + hair |
| summer | 夏日 | 米白印花短袖衬衫 + 白背心 + 米色亚麻短裤 + 小白鞋 | full + hair |

新套装原图存档：`src/modules/character/layers/outfits/<id>.png` 与 `<id>_hair.png`（领取自同一张参考图的 `alma image generate --aspect 9:16 --reference ...`，输出恰好同为 941×1672 透明 PNG）。

## 7. 再加一套新衣服（2D 版）

1. `alma image generate --aspect 9:16 --reference <原参考图> "Keep the SAME character ... Change ONLY the clothes: <描述> ... transparent background, PNG with alpha"`；
2. `alma image edit <新图> "Layer extraction, pixel-aligned ... keep only the HAIR ..."` 得到前景头发层（可选，有了才有视差）；
3. 转成 webp 放 `src/assets/character/<id>/full.webp` 和 `hair.webp`，原图存档到 `layers/outfits/`；
4. 在 `Character2D.tsx` 的 `OUTFITS` 里加一项（id / label / accent / layers）；健康页换装 chips 自动出现。
