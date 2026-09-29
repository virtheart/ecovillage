/**
 * 订单表（AGENTS.md §29 订单系统 / §28 经济与需求 / §35 订单产出科技点）。
 *
 * 节奏：minDay 3 的"餐厅要 50 个番茄"→ minDay 120 的"自动化农场订单：
 * 1000 玉米 + 500 鸡蛋 + 200 牛奶"→ minDay 200 的智慧村庄交付。
 * rewardTech 与 constants.TECH_POINT_PER_ORDER(3) 同量级，后期订单是主要科技点来源。
 * 所有 requires 的 itemId 均存在于 data/items.ts。
 */

import type { OrderDefinition } from '../types';

export const ORDERS: OrderDefinition[] = [
  {
    id: 'order_tomato_restaurant', title: '乡村餐厅的番茄订单', client: '村口餐厅',
    requires: [{ itemId: 'tomato', count: 50 }],
    rewardGold: 220, rewardTech: 3, deadlineDays: 12, minDay: 3
  },
  {
    id: 'order_wheat_bakery', title: '面包坊小麦供货', client: '流动面包坊',
    requires: [{ itemId: 'wheat', count: 60 }],
    rewardGold: 200, rewardTech: 3, deadlineDays: 14, minDay: 6
  },
  {
    id: 'order_egg_market', title: '集市鸡蛋批量收购', client: '集市摊位',
    requires: [{ itemId: 'egg', count: 40 }],
    rewardGold: 180, rewardTech: 4, deadlineDays: 12, minDay: 8
  },
  {
    id: 'order_timber_build', title: '建筑队木材与石料合同', client: '建筑队',
    requires: [{ itemId: 'wood', count: 120 }, { itemId: 'stone', count: 60 }],
    rewardGold: 320, rewardTech: 5, deadlineDays: 16, minDay: 12
  },
  {
    id: 'order_compost_eco', title: '生态小组堆肥订单', client: '生态小组',
    requires: [{ itemId: 'compost', count: 20 }, { itemId: 'grass', count: 30 }],
    rewardGold: 280, rewardTech: 6, deadlineDays: 14, minDay: 16
  },
  {
    id: 'order_veg_inn', title: '民宿应季蔬菜包', client: '山村民宿',
    requires: [{ itemId: 'potato', count: 50 }, { itemId: 'cabbage', count: 30 }, { itemId: 'carrot', count: 30 }],
    rewardGold: 340, rewardTech: 6, deadlineDays: 15, minDay: 20
  },
  {
    id: 'order_tool_shop', title: '农具铺代工订单', client: '农具铺',
    requires: [{ itemId: 'hoe', count: 3 }, { itemId: 'sickle', count: 3 }, { itemId: 'bucket', count: 4 }],
    rewardGold: 300, rewardTech: 5, deadlineDays: 14, minDay: 22
  },
  {
    id: 'order_cloth_textile', title: '纺织坊棉料订单', client: '纺织坊',
    requires: [{ itemId: 'cotton', count: 60 }, { itemId: 'cloth', count: 10 }],
    rewardGold: 480, rewardTech: 8, deadlineDays: 18, minDay: 25
  },
  {
    id: 'order_dairy_works', title: '奶酪工坊牛奶订单', client: '奶酪工坊',
    requires: [{ itemId: 'milk', count: 60 }, { itemId: 'butter', count: 10 }],
    rewardGold: 560, rewardTech: 8, deadlineDays: 20, minDay: 30
  },
  {
    id: 'order_school_meal', title: '村小学营养餐', client: '村小学',
    requires: [{ itemId: 'wheat', count: 80 }, { itemId: 'egg', count: 60 }, { itemId: 'apple', count: 40 }, { itemId: 'bread', count: 20 }],
    rewardGold: 820, rewardTech: 10, deadlineDays: 22, minDay: 40
  },
  {
    id: 'order_fruit_hotel', title: '温泉旅馆水果供应', client: '温泉旅馆',
    requires: [{ itemId: 'strawberry', count: 100 }, { itemId: 'grape', count: 80 }, { itemId: 'pear', count: 50 }],
    rewardGold: 1100, rewardTech: 12, deadlineDays: 25, minDay: 55
  },
  {
    id: 'order_village_expansion', title: '村庄扩建材料合同', client: '村委会',
    requires: [{ itemId: 'plank', count: 120 }, { itemId: 'board', count: 60 }, { itemId: 'iron', count: 40 }, { itemId: 'fence', count: 30 }],
    rewardGold: 1600, rewardTech: 15, deadlineDays: 30, minDay: 70
  },
  {
    id: 'order_honey_export', title: '外地商人蜂蜜出口单', client: '外地商人',
    requires: [{ itemId: 'honey', count: 120 }, { itemId: 'wine', count: 30 }],
    rewardGold: 2000, rewardTech: 18, deadlineDays: 28, minDay: 85
  },
  {
    id: 'order_auto_farm', title: '自动化农场大订单', client: '区域食品集团',
    requires: [{ itemId: 'corn', count: 1000 }, { itemId: 'egg', count: 500 }, { itemId: 'milk', count: 200 }],
    rewardGold: 6000, rewardTech: 30, deadlineDays: 40, minDay: 120
  },
  {
    id: 'order_eco_certify', title: '生态村认证交付', client: '生态委员会',
    requires: [{ itemId: 'compost', count: 300 }, { itemId: 'honey', count: 150 }, { itemId: 'medicine', count: 60 }],
    rewardGold: 4200, rewardTech: 25, deadlineDays: 35, minDay: 150
  },
  {
    id: 'order_smart_village', title: '智慧村庄设备交付', client: '科技考察团',
    requires: [{ itemId: 'auto_tool', count: 4 }, { itemId: 'circuit', count: 20 }, { itemId: 'battery', count: 10 }, { itemId: 'ai_core', count: 1 }],
    rewardGold: 12000, rewardTech: 40, deadlineDays: 45, minDay: 200
  }
];
