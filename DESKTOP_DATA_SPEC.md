# 量房标尺 · 电脑端看图软件数据对接规范（v1）

本规范定义了移动端 PWA（`bosch-measure-pwa`）导出的 **“一包两用”量房项目 ZIP 包** 结构与字段契约，供独立的电脑端只读看图软件（如 Electron / Tauri / Web 本地工具）直接解析与无损矢量渲染。

---

## 1. ZIP 包目录结构

导出文件名：`{小区项目名}_量房图.zip`

```text
{小区项目名}/
├── 01_客厅电视墙.jpg          # 已合成标注的高清成品图（微信/系统直接查看）
├── 02_主卧衣柜.jpg
├── project.json               # 电脑端看图软件核心数据清单（UTF-8）
├── measurements.csv           # 尺寸明细表（UTF-8 BOM，Excel / WPS 直接打开）
└── raw/                       # 无标注纯净原图（与成品图同名，供叠加矢量标注）
    ├── 01_客厅电视墙.jpg
    └── 02_主卧衣柜.jpg
```

> **兼容提示**：可在移动端「设置 → 导出 ZIP 附带电脑端数据包」中开关（默认开启）。关闭时仅导出成品 JPG 图片。

---

## 2. `project.json` 结构与字段说明

```json
{
  "schema": "bosch-measure-project",
  "schemaVersion": 1,
  "exportedAt": 1798717000000,
  "exportedAtIso": "2026-12-31T11:36:40.000Z",
  "unit": "mm",
  "displayOptions": {
    "hideUnitMm": true,
    "calibrationOffsetMm": 0
  },
  "project": {
    "id": "uuid-...",
    "name": "碧桂园3-2-1001",
    "note": "王总全屋定制 / 初测",
    "createdAt": 1798700000000,
    "updatedAt": 1798716500000
  },
  "summary": {
    "photoCount": 2,
    "totalAnnotations": 5,
    "lineCount": 3,
    "measuredLineCount": 3,
    "rectCount": 1,
    "textCount": 1
  },
  "photos": [
    {
      "index": 1,
      "id": "photo-uuid-...",
      "name": "客厅电视墙",
      "width": 1920,
      "height": 2560,
      "createdAt": 1798701000000,
      "updatedAt": 1798715000000,
      "annotatedImage": "01_客厅电视墙.jpg",
      "rawImage": "raw/01_客厅电视墙.jpg",
      "annotations": [
        {
          "id": "ann-1",
          "type": "line",
          "p1": { "x": 0.12, "y": 0.45 },
          "p2": { "x": 0.88, "y": 0.45 },
          "valueMm": 2840,
          "label": "净宽",
          "color": "#22c55e",
          "source": "ble",
          "locked": true,
          "updatedAt": 1798715000000
        },
        {
          "id": "ann-2",
          "type": "rect",
          "p1": { "x": 0.25, "y": 0.60 },
          "p2": { "x": 0.36, "y": 0.72 },
          "label": "强电箱",
          "color": "#38bdf8",
          "updatedAt": 1798715010000
        },
        {
          "id": "ann-3",
          "type": "text",
          "pos": { "x": 0.70, "y": 0.20 },
          "text": "梁高300",
          "color": "#facc15",
          "updatedAt": 1798715020000
        }
      ]
    }
  ]
}
```

### 顶层字段
| 字段 | 类型 | 说明 |
|---|---|---|
| `schema` | `string` | 固定为 `"bosch-measure-project"`，用于电脑端校验合法性 |
| `schemaVersion` | `number` | 当前为 `1`，后续扩字段时保证向后兼容 |
| `unit` | `"mm"` | 全局尺寸单位（统一毫米） |
| `displayOptions.hideUnitMm` | `boolean` | 移动端当前是否隐藏数字后的 `mm` 后缀 |
| `displayOptions.calibrationOffsetMm` | `number` | 导出时设备设置的固定校准偏移量（**数值已叠加过该偏移**，此处仅用于留痕溯源） |
| `project` | `object` | 小区项目元数据（`id` / `name` / `note` / `createdAt` / `updatedAt`） |
| `summary` | `object` | 统计摘要（照片数、标注总数、尺寸线/已测线/矩形/文字数量） |
| `photos` | `array` | 按当前项目顺序（默认创建时间倒序）排列的照片列表 |

### 标注对象 `annotations[]`
所有坐标均为 **归一化相对坐标 `[0..1]`**，电脑端还原真实绘制像素坐标方式为：
```text
pixelX = point.x * imageNaturalWidth
pixelY = point.y * imageNaturalHeight
```

| `type` | 坐标字段 | 内容字段 | 其他字段 |
|---|---|---|---|
| `"line"` | `p1`, `p2` | `valueMm: number \| null`, `label?: string` | `color`, `source?: "ble" \| "manual" \| "sim"`, `locked?: boolean`, `triClearance?: { samples: [number \| null, number \| null, number \| null], toleranceMm?: number }`, `updatedAt` |
| `"rect"` | `p1`, `p2` | `label?: string` | `color`, `locked?: boolean`, `updatedAt` |
| `"text"` | `pos` | `text: string` | `color`, `locked?: boolean`, `updatedAt` |

### 可选防返工扩展字段（v1.1 向后兼容，`schemaVersion` 仍为 `1`）
- `LineAnnotation.triClearance`：三段净空（上 / 中 / 下）原始测值与单线超差阈值；`valueMm` 始终等于其中有效测值的最小值（最小净空）。
- `photos[].checklist`：空间防漏检查清单 `{ category: "bedroom" | "dining" | "living" | "kitchen" | "bathroom" | "balcony", items: Array<{ id, label, required?, hint?, checked, checkedAt?, custom? }>, updatedAt }`。

---

## 3. 电脑端渲染与阅读模式建议
1. **双模式切换**：加载 `raw/{photo}` 作为底图并按 `annotations` 实时绘制矢量层，即可实现：
   * 一键 **显示 / 隐藏标注**（看清墙面瓷砖/插座/管线原貌）
   * 放大到 400%~800% 时箭头与数字依然锐利无锯齿
   * 若 `raw/` 缺失，自动回退直接显示 `annotatedImage` 成品图
2. **与手机端保持一致的通透风格**：
   * 细线宽、小箭头、文字无实心黑底框（采用纯黑粗描边 + 高亮色填充）
   * 长线段中心断线留空放数字，短线段法线偏移
   * `hideUnitMm === true` 时只显示纯数字，并在画布角标统一注明 `单位: mm`
3. **电脑端高效查阅功能推荐**：
   * 拖拽打开 `.zip` 或直接选择解压后的项目文件夹
   * 左侧空间缩略图栏 + 中间画布（滚轮缩放、拖拽平移）+ 右侧尺寸清单（点击尺寸行高亮图中对应线，点击数值一键 **复制到剪贴板** 方便粘贴进 CAD / 酷家乐 / 三维家）
   * 顶部搜索框按空间名 / 备注文字 / 毫米数值快速筛选
   * 键盘 `←` / `→` 翻页、`Space` 切换显示/隐藏标注、`R` 复位视图

---

## 4. `measurements.csv` 列说明
编码为 **UTF-8 with BOM**，包含 12 列：
`序号,空间名称,类型,数值(mm),备注或文字,颜色,数据来源,是否锁定,照片创建时间,标注更新时间,成品图文件,原图文件`
