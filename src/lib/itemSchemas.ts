// Shapes of structured items inside array / object fields. The dictionary
// only says "array" or "object"; these templates tell the editors which
// sub-fields to render for the common cases, with a generic fallback.

export type ItemFieldType = "text" | "number" | "date" | "textarea" | "select" | "password";

export interface ItemField {
  key: string;
  label: string;
  type: ItemFieldType;
  options?: string[];
  suffix?: string;
  placeholder?: string;
  sensitive?: boolean;
  wide?: boolean;
}

export interface ItemSchema {
  /** singular name shown in buttons, e.g. "添加家庭成员" */
  verb: string;
  primary: string;
  secondary?: string;
  badge?: string;
  fields: ItemField[];
}

const f = (key: string, label: string, type: ItemFieldType = "text", extra: Partial<ItemField> = {}): ItemField => ({
  key,
  label,
  type,
  ...extra,
});

const person = (verb = "添加人物"): ItemSchema => ({
  verb,
  primary: "name",
  secondary: "relation",
  badge: "relation",
  fields: [
    f("name", "姓名"),
    f("relation", "关系", "text", { placeholder: "父亲 / 朋友 / 同事…" }),
    f("phone", "电话", "text", { sensitive: true }),
    f("birthday", "生日", "date"),
    f("note", "备注", "textarea", { wide: true }),
  ],
});

const device: ItemSchema = {
  verb: "添加设备",
  primary: "brand_model",
  secondary: "device_type",
  badge: "device_type",
  fields: [
    f("device_type", "设备类型", "text", { placeholder: "手机 / 笔记本 / 相机…" }),
    f("brand_model", "品牌型号"),
    f("serial_no", "序列号", "text", { sensitive: true }),
    f("purchase_date", "购买日期", "date"),
    f("purchase_price", "购买价", "number", { suffix: "元" }),
    f("warranty_until", "保修到期", "date"),
    f("current_value", "当前估值", "number", { suffix: "元" }),
    f("note", "备注", "textarea", { wide: true }),
  ],
};

const account = (verb: string, primaryLabel = "名称"): ItemSchema => ({
  verb,
  primary: "name",
  secondary: "username",
  fields: [
    f("name", primaryLabel),
    f("username", "账号 / 用户名"),
    f("note", "备注", "textarea", { wide: true }),
  ],
});

const simpleName = (verb: string, label = "名称"): ItemSchema => ({
  verb,
  primary: "name",
  secondary: "note",
  fields: [f("name", label), f("note", "备注", "textarea", { wide: true })],
});

const ARRAY_SCHEMAS: Record<string, ItemSchema> = {
  // contact & social
  "contact_social.family_members": person("添加家庭成员"),
  "contact_social.parents": person("添加父母"),
  "contact_social.children": person("添加子女"),
  "contact_social.friends": person("添加朋友"),
  "contact_social.colleagues": person("添加同事"),
  "contact_social.trusted_contacts": person("添加可信联系人"),
  "contact_social.social_accounts": account("添加社交账号", "平台"),
  "security_privacy.trusted_contacts": person("添加可信联系人"),

  // health
  "health.allergy_history": { verb: "添加过敏史", primary: "name", secondary: "note", fields: [f("name", "过敏原"), f("note", "反应 / 备注", "textarea", { wide: true })] },
  "health.medical_history": {
    verb: "添加病史", primary: "name", secondary: "date",
    fields: [f("name", "疾病 / 情况"), f("date", "确诊日期", "date"), f("hospital", "医院"), f("note", "备注", "textarea", { wide: true })],
  },
  "health.medication": { verb: "添加用药", primary: "name", secondary: "dose", fields: [f("name", "药品"), f("dose", "剂量 / 频次"), f("note", "备注", "textarea", { wide: true })] },
  "health.vaccination": { verb: "添加疫苗", primary: "name", secondary: "date", fields: [f("name", "疫苗"), f("date", "接种日期", "date"), f("note", "备注", "textarea", { wide: true })] },

  // career
  "education_career.certificates": { verb: "添加证书", primary: "name", secondary: "issuer", fields: [f("name", "证书名称"), f("issuer", "颁发机构"), f("date", "获得日期", "date"), f("note", "备注", "textarea", { wide: true })] },
  "education_career.languages": { verb: "添加语言", primary: "name", secondary: "level", fields: [f("name", "语言"), f("level", "水平", "select", { options: ["母语", "流利", "日常", "入门"] })] },
  "education_career.skills": { verb: "添加技能", primary: "name", secondary: "level", fields: [f("name", "技能"), f("level", "熟练度", "select", { options: ["了解", "熟悉", "熟练", "精通"] })] },

  // housing
  "housing.roommates": person("添加室友"),

  // assets
  "assets.electronics": device,
  "digital_assets.device_list": device,
  "assets.valuables": { verb: "添加贵重物品", primary: "name", secondary: "value", fields: [f("name", "物品"), f("value", "估值", "number", { suffix: "元" }), f("note", "备注", "textarea", { wide: true })] },
  "assets.collections": { verb: "添加收藏", primary: "name", secondary: "value", fields: [f("name", "藏品"), f("value", "估值", "number", { suffix: "元" }), f("note", "备注", "textarea", { wide: true })] },

  // legal & insurance
  "legal_insurance.commercial_insurance": {
    verb: "添加保单", primary: "insurer", secondary: "type",
    fields: [f("insurer", "保险公司"), f("type", "险种"), f("policyNo", "保单号", "text", { sensitive: true }), f("premium", "保费", "number", { suffix: "元" }), f("expiry", "到期日", "date"), f("note", "备注", "textarea", { wide: true })],
  },
  "legal_insurance.contracts": { verb: "添加合同", primary: "name", secondary: "party", fields: [f("name", "合同名称"), f("party", "对方"), f("date", "签订日期", "date"), f("note", "备注", "textarea", { wide: true })] },
  "legal_insurance.tax_record": { verb: "添加纳税记录", primary: "year", secondary: "amount", fields: [f("year", "年份"), f("amount", "金额", "number", { suffix: "元" }), f("note", "备注", "textarea", { wide: true })] },
  "legal_insurance.legal_disputes": { verb: "添加纠纷", primary: "name", secondary: "status", fields: [f("name", "事项"), f("status", "状态", "select", { options: ["进行中", "已解决", "已搁置"] }), f("note", "备注", "textarea", { wide: true })] },
  "legal_insurance.authorization": { verb: "添加授权", primary: "name", secondary: "date", fields: [f("name", "授权事项"), f("date", "日期", "date"), f("note", "备注", "textarea", { wide: true })] },

  // digital
  "digital_assets.accounts": account("添加账号", "平台 / 服务"),
  "digital_assets.cloud_storage": { verb: "添加云盘", primary: "name", secondary: "account", fields: [f("name", "服务"), f("account", "账号"), f("note", "备注", "textarea", { wide: true })] },
  "digital_assets.subscriptions": { verb: "添加订阅", primary: "name", secondary: "fee", fields: [f("name", "服务"), f("fee", "费用", "number", { suffix: "元" }), f("cycle", "周期", "select", { options: ["月", "季", "年", "一次性"] }), f("renew_date", "续费日", "date"), f("note", "备注", "textarea", { wide: true })] },
  "digital_assets.domains": { verb: "添加域名", primary: "name", secondary: "url", fields: [f("name", "域名"), f("url", "解析 / 备注网址"), f("expiry", "到期日", "date"), f("note", "备注", "textarea", { wide: true })] },
  "digital_assets.websites": { verb: "添加网站", primary: "name", secondary: "url", fields: [f("name", "网站"), f("url", "网址"), f("note", "备注", "textarea", { wide: true })] },
  "digital_assets.game_accounts": account("添加游戏账号", "游戏"),
  "digital_assets.virtual_currency": { verb: "添加虚拟货币", primary: "name", secondary: "amount", fields: [f("name", "币种"), f("amount", "数量", "number"), f("note", "备注", "textarea", { wide: true })] },
  "digital_assets.photos": simpleName("添加照片记录", "名称 / 位置"),
  "digital_assets.videos": simpleName("添加视频记录", "名称 / 位置"),
  "digital_assets.documents": simpleName("添加文档记录", "文档名"),

  // habits
  "habits_interests.reading": { verb: "添加书籍", primary: "title", secondary: "author", badge: "status", fields: [f("title", "书名"), f("author", "作者"), f("status", "状态", "select", { options: ["想读", "在读", "读完"] }), f("note", "备注", "textarea", { wide: true })] },
  "habits_interests.travel_history": { verb: "添加足迹", primary: "place", secondary: "date", fields: [f("place", "地点"), f("date", "时间", "date"), f("note", "备注", "textarea", { wide: true })] },
  "habits_interests.pets": { verb: "添加宠物", primary: "name", secondary: "species", fields: [f("name", "名字"), f("species", "品种 / 类型"), f("birthday", "生日", "date"), f("note", "备注", "textarea", { wide: true })] },
  "habits_interests.sports": { verb: "添加运动", primary: "name", secondary: "frequency", fields: [f("name", "项目"), f("frequency", "频率", "text", { placeholder: "每周 3 次" })] },
  "habits_interests.music": { verb: "添加音乐", primary: "name", secondary: "note", fields: [f("name", "歌手 / 专辑 / 曲名"), f("note", "备注", "textarea", { wide: true })] },
  "habits_interests.movies": { verb: "添加影视", primary: "name", secondary: "note", fields: [f("name", "片名"), f("note", "备注", "textarea", { wide: true })] },
  "habits_interests.annual_plan": { verb: "添加年度计划", primary: "title", secondary: "status", badge: "status", fields: [f("title", "计划"), f("status", "状态", "select", { options: ["未开始", "进行中", "已完成"] }), f("note", "备注", "textarea", { wide: true })] },
  "habits_interests.habit_tracking": { verb: "添加习惯", primary: "name", secondary: "streak", fields: [f("name", "习惯"), f("streak", "连续天数", "number", { suffix: "天" }), f("note", "备注", "textarea", { wide: true })] },

  // hippo extras
  "credentials.items": {
    verb: "添加凭证", primary: "service", secondary: "username", badge: "service",
    fields: [f("service", "服务 / 网站"), f("url", "网址"), f("username", "账号"), f("password", "密码", "password", { sensitive: true }), f("note", "备注", "textarea", { wide: true })],
  },
  "reminders.items": {
    verb: "添加到期事项", primary: "name", secondary: "date", badge: "date",
    fields: [f("name", "事项"), f("date", "到期日", "date"), f("note", "备注", "textarea", { wide: true })],
  },
  "documents.files": {
    verb: "添加附件", primary: "name", secondary: "addedAt",
    fields: [f("name", "文件名"), f("note", "备注", "textarea", { wide: true })],
  },
};

const OBJECT_SCHEMAS: Record<string, ItemSchema> = {
  "contact_social.spouse": { verb: "配偶", primary: "name", fields: [f("name", "姓名"), f("phone", "电话", "text", { sensitive: true }), f("birthday", "生日", "date"), f("note", "备注", "textarea", { wide: true })] },
  "contact_social.mentor": { verb: "导师", primary: "name", fields: [f("name", "姓名"), f("phone", "电话", "text", { sensitive: true }), f("note", "备注", "textarea", { wide: true })] },
  "assets.property": { verb: "房产", primary: "name", fields: [f("name", "房产"), f("address", "地址"), f("value", "估值", "number", { suffix: "元" }), f("note", "备注", "textarea", { wide: true })] },
  "assets.vehicle": { verb: "车辆", primary: "name", fields: [f("name", "车辆"), f("plate", "车牌"), f("value", "估值", "number", { suffix: "元" }), f("purchase_date", "购买日期", "date"), f("note", "备注", "textarea", { wide: true })] },
  "assets.phone": device,
  "assets.laptop": device,
  "assets.tablet": device,
  "assets.camera": device,
  "assets.headphones": device,
  "assets.hard_drive": device,
  "habits_interests.daily_routine": { verb: "作息", primary: "wake", fields: [f("wake", "起床", "text", { placeholder: "07:30" }), f("sleep", "入睡", "text", { placeholder: "23:30" }), f("work", "工作时段"), f("note", "备注", "textarea", { wide: true })] },
  "security_privacy.access_permission": { verb: "访问权限", primary: "note", fields: [f("note", "说明", "textarea", { wide: true })] },
  "security_privacy.privacy_setting": { verb: "隐私设置", primary: "note", fields: [f("note", "说明", "textarea", { wide: true })] },
  "security_privacy.account_recovery": { verb: "账号恢复信息", primary: "note", fields: [f("note", "说明", "textarea", { wide: true })] },
};

/** Schema for an array field, or undefined for the generic name/note form. */
export function getItemSchema(fieldId: string): ItemSchema | undefined {
  return ARRAY_SCHEMAS[fieldId];
}

/** Schema for an object field. */
export function getObjectSchema(fieldId: string): ItemSchema | undefined {
  return OBJECT_SCHEMAS[fieldId];
}

/** True if the field contains a list of credentials we must treat specially. */
export function isCredentialField(fieldId: string): boolean {
  return fieldId === "credentials.items";
}
