import {
  createId,
  type ChecklistItem,
  type ChecklistTemplateItem,
  type PhotoChecklist,
  type SpaceChecklistCategory,
} from '../types/measure';

export interface ChecklistCategoryMeta {
  key: SpaceChecklistCategory;
  label: string;
  featured?: boolean;
}

export const CHECKLIST_CATEGORIES: readonly ChecklistCategoryMeta[] = [
  { key: 'bedroom', label: '卧室', featured: true },
  { key: 'dining', label: '餐厅', featured: true },
  { key: 'living', label: '客厅' },
  { key: 'kitchen', label: '厨房' },
  { key: 'bathroom', label: '卫生间' },
  { key: 'balcony', label: '阳台/玄关' },
] as const;

export const DEFAULT_CHECKLIST_TEMPLATES: Record<
  SpaceChecklistCategory,
  ChecklistTemplateItem[]
> = {
  bedroom: [
    {
      id: 'bed-height',
      label: '净层高（多点避梁）',
      required: true,
      hint: '四角及衣柜位多点测，记清梁下净高',
    },
    {
      id: 'bed-wardrobe-width',
      label: '衣柜位净宽（上/中/下三段）',
      required: true,
      hint: '建议开三段校验，取最小值下单',
    },
    {
      id: 'bed-wardrobe-depth',
      label: '衣柜墙垛深与墙体垂直度',
      required: true,
      hint: '核对侧板深度，防超墙垛或撞门套',
    },
    {
      id: 'bed-door',
      label: '房门洞宽/高/墙厚及门垛宽',
      required: true,
      hint: '留足门套线宽度，防衣柜门打架',
    },
    {
      id: 'bed-bay-window',
      label: '飘窗宽/深/高及窗台离地高',
      hint: '核对左右窗垛与台面压边余量',
    },
    {
      id: 'bed-headboard',
      label: '床头墙总宽与双控/插座定位',
      required: true,
      hint: '距两侧墙及距地高，防床头柜挡插座',
    },
    {
      id: 'bed-curtain-box',
      label: '窗帘盒宽/深与顶部净空',
      hint: '确认轨道暗装深度与电动窗帘电源',
    },
    {
      id: 'bed-ac',
      label: '空调位/挂机孔/风口位置',
      hint: '核对冷媒孔距顶距墙，防衣柜顶板遮挡',
    },
    {
      id: 'bed-skirting',
      label: '踢脚线/石膏线厚及开关避让',
      hint: '确认衣柜靠墙切槽或收口条余量',
    },
    {
      id: 'bed-floor',
      label: '地面落差与完成面预留',
      hint: '木地板/瓷砖厚度，留足门底缝',
    },
  ],
  dining: [
    {
      id: 'din-sideboard-width',
      label: '餐边柜位净宽（上/中/下三段）',
      required: true,
      hint: '嵌入式/到顶必测三段取最小净空',
    },
    {
      id: 'din-sideboard-depth',
      label: '餐边柜进深与墙垛/柱子尺寸',
      required: true,
      hint: '兼顾柜深与餐桌通道余量',
    },
    {
      id: 'din-ceiling',
      label: '梁下净高 / 吊顶下净高',
      required: true,
      hint: '核对柜顶收口与中央空调风口避让',
    },
    {
      id: 'din-fridge',
      label: '冰箱/高柜预留宽/深/高',
      required: true,
      hint: '核对零嵌或常规散热两侧及顶部留缝',
    },
    {
      id: 'din-mep',
      label: '台面插座、管线机/直饮水点位',
      required: true,
      hint: '距墙+距地定位，确认上下水及电源',
    },
    {
      id: 'din-table-zone',
      label: '餐桌区净宽/净长与走道动线',
      hint: '餐椅拉开后通道建议 ≥ 800mm',
    },
    {
      id: 'din-pendant',
      label: '餐吊灯顶面中线定位',
      hint: '按餐边柜完工面起算，防吊灯装偏',
    },
    {
      id: 'din-door',
      label: '周边门洞/垭口宽/高/墙厚',
      hint: '核对厨房门/入户门套线避让距离',
    },
    {
      id: 'din-panel',
      label: '墙面开关/强弱电箱/暖气片',
      hint: '确认是否被餐边柜遮挡需移位或开背板',
    },
    {
      id: 'din-floor',
      label: '地面完成面标高与踢脚线厚',
      hint: '核对柜底离地高度与靠墙收口条厚度',
    },
  ],
  living: [
    { id: 'liv-tv-wall', label: '电视背景墙总宽/净高', required: true },
    { id: 'liv-tri-width', label: '电视柜/满墙柜位三段净宽', required: true },
    { id: 'liv-beam', label: '吊顶下与梁下净高', required: true },
    { id: 'liv-socket', label: '电视/宽带/弱电插座定位', required: true },
    { id: 'liv-curtain', label: '窗帘盒宽/深与电源位置' },
    { id: 'liv-sofa', label: '沙发墙总宽与通道尺寸' },
    { id: 'liv-skirting', label: '踢脚线厚度与石膏线收口' },
  ],
  kitchen: [
    { id: 'kit-wall', label: '各墙面净宽与垂直度（贴砖后）', required: true },
    { id: 'kit-height', label: '吊顶下净高（扣板厚确认）', required: true },
    { id: 'kit-pipe', label: '烟道/燃气管/燃气表尺寸与定位', required: true },
    { id: 'kit-water', label: '冷热水口、角阀与下水管定位', required: true },
    { id: 'kit-window', label: '窗洞宽/高、窗台高与内开避让', required: true },
    { id: 'kit-door', label: '门洞宽/高/墙垛与门套宽', required: true },
    { id: 'kit-appliance', label: '烟机/灶具/洗碗机/蒸烤箱预留位' },
    { id: 'kit-socket', label: '台面及高柜插座距墙距地高' },
  ],
  bathroom: [
    { id: 'bat-vanity', label: '浴室柜位净宽（三段）与进深', required: true },
    { id: 'bat-water', label: '冷热水口、墙排/地排定位', required: true },
    { id: 'bat-height', label: '铝扣板吊顶净高', required: true },
    { id: 'bat-toilet', label: '马桶坑距与旁侧电源位置', required: true },
    { id: 'bat-shower', label: '淋浴区宽/深与挡水条尺寸' },
    { id: 'bat-door', label: '卫生间门洞宽/高与开门方向' },
  ],
  balcony: [
    { id: 'bal-cabinet', label: '柜体位净宽（三段）与进深', required: true },
    { id: 'bal-height', label: '梁下/吊顶下净高', required: true },
    { id: 'bal-pipe', label: '雨水/冷凝管及地漏位置', required: true },
    { id: 'bal-mep', label: '洗衣机上下水、插座与强弱电箱', required: true },
    { id: 'bal-window', label: '窗框/门垛余量与晾衣架避让' },
    { id: 'bal-floor', label: '高低差、门槛石与踢脚线厚' },
  ],
};

export function getCategoryLabel(category: SpaceChecklistCategory): string {
  return CHECKLIST_CATEGORIES.find((c) => c.key === category)?.label ?? '卧室';
}

export function detectChecklistCategory(spaceName: string): SpaceChecklistCategory {
  const s = spaceName.trim();
  if (/餐|酒柜|西厨|水吧/.test(s)) return 'dining';
  if (/厨|橱柜|灶|烟道/.test(s)) return 'kitchen';
  if (/卫|浴|厕|洗手间/.test(s)) return 'bathroom';
  if (/阳台|玄关|入户|门厅|鞋柜|储物/.test(s)) return 'balcony';
  if (/客厅|电视|沙发/.test(s)) return 'living';
  if (/卧|衣柜|床|儿童|次卧|主卧|书房|塌塌米|榻榻米|衣帽/.test(s)) return 'bedroom';
  return 'bedroom';
}

export function getEffectiveTemplate(
  category: SpaceChecklistCategory,
  customTemplates?: Partial<Record<SpaceChecklistCategory, ChecklistTemplateItem[]>>
): ChecklistTemplateItem[] {
  const custom = customTemplates?.[category];
  if (Array.isArray(custom) && custom.length > 0) {
    return custom;
  }
  return DEFAULT_CHECKLIST_TEMPLATES[category];
}

export function createChecklistFromTemplate(
  category: SpaceChecklistCategory,
  customTemplates?: Partial<Record<SpaceChecklistCategory, ChecklistTemplateItem[]>>
): PhotoChecklist {
  const tpl = getEffectiveTemplate(category, customTemplates);
  const items: ChecklistItem[] = tpl.map((t) => ({
    id: t.id || createId(),
    label: t.label,
    required: t.required,
    hint: t.hint,
    checked: false,
  }));
  return {
    category,
    items,
    updatedAt: Date.now(),
  };
}

export interface ChecklistProgress {
  total: number;
  checked: number;
  requiredTotal: number;
  requiredChecked: number;
  allRequiredDone: boolean;
}

export function getChecklistProgress(checklist?: PhotoChecklist): ChecklistProgress {
  if (!checklist || !Array.isArray(checklist.items) || checklist.items.length === 0) {
    return {
      total: 0,
      checked: 0,
      requiredTotal: 0,
      requiredChecked: 0,
      allRequiredDone: false,
    };
  }
  const total = checklist.items.length;
  const checked = checklist.items.filter((i) => i.checked).length;
  const req = checklist.items.filter((i) => Boolean(i.required));
  const requiredTotal = req.length;
  const requiredChecked = req.filter((i) => i.checked).length;
  const allRequiredDone = requiredTotal > 0 ? requiredChecked === requiredTotal : checked === total;

  return {
    total,
    checked,
    requiredTotal,
    requiredChecked,
    allRequiredDone,
  };
}
