// Command seed fills an unlocked vault with demo data for UI development.
// It is a developer utility: `go run ./cmd/seed -pw <master password> [-data <dir>]`.
package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"hippocampus/internal/dict"
	"hippocampus/internal/vault"
)

type kv struct {
	id  string
	val any
}

func main() {
	dataDir := flag.String("data", "", "vault directory (default: per-user app data dir)")
	pw := flag.String("pw", "", "master password of the existing vault")
	autolock := flag.Int("autolock", -1, "override Aut oLockMinutes (dev convenience)")
	flag.Parse()
	if *pw == "" {
		log.Fatal("-pw is required")
	}
	dir := *dataDir
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			log.Fatal(err)
		}
		dir = filepath.Join(base, "Hippocampus")
	}
	d, err := dict.Load()
	if err != nil {
		log.Fatal(err)
	}
	v, err := vault.Open(filepath.Join(dir, "vault.dat"), d)
	if err != nil {
		log.Fatal(err)
	}
	if !v.Status().Exists {
		if _, err := v.Setup(*pw); err != nil {
			log.Fatalf("setup: %v", err)
		}
		fmt.Println("created a new vault")
	} else if err := v.Unlock(*pw); err != nil {
		log.Fatalf("unlock: %v", err)
	}
	if err := v.Reauth(*pw); err != nil {
		log.Fatalf("reauth: %v", err)
	}
	if *autolock >= 0 {
		st := v.GetSettings()
		st.AutoLockMinutes = *autolock
		st.LockOnBlur = false
		if err := v.SetSettings(st); err != nil {
			log.Fatalf("set settings: %v", err)
		}
		fmt.Printf("settings: autoLock=%d lockOnBlur=false\n", *autolock)
		v.Lock()
		return
	}

	now := time.Now().Format(time.RFC3339)
	fileID, err := v.SaveAttachment("身份证扫描件.pdf", []byte("%PDF-1.4 demo attachment for Hippocampus"))
	if err != nil {
		log.Printf("attachment: %v", err)
	}

	items := []kv{
		// basic
		{"basic.name", "林知遥"},
		{"basic.nickname", "小遥"},
		{"basic.gender", "女"},
		{"basic.birth_date", "1998-06-15"},
		{"basic.nationality", "中国"},
		{"basic.ethnicity", "汉族"},
		{"basic.native_place", "浙江杭州"},
		{"basic.marital_status", "未婚"},
		{"basic.blood_type", "O"},
		{"basic.zodiac", "双子座"},
		{"basic.political_status", "群众"},
		{"basic.religion", "无"},
		{"basic.id_number", "330102199806150028"},

		// health
		{"health.height_cm", 167.0},
		{"health.weight_kg", 56.5},
		{"health.body_fat_rate", 22.8},
		{"health.vision_left_degree", -3.5},
		{"health.vision_right_degree", -3.25},
		{"health.astigmatism_left", 0.5},
		{"health.astigmatism_right", 0.5},
		{"health.pupil_distance", 62},
		{"health.hearing", "正常"},
		{"health.blood_pressure", "112/72"},
		{"health.heart_rate", 68},
		{"health.sleep_hours", 7.5},
		{"health.exercise_frequency", "每周 3 次"},
		{"health.diet_preference", "清淡均衡"},
		{"health.smoking", false},
		{"health.drinking", false},
		{"health.physical_exam_date", "2026-11-28"},
		{"health.dental_status", "正常"},
		{"health.allergy_history", []any{map[string]any{"name": "花粉", "note": "春秋季轻微"}}},
		{"health.medical_history", []any{map[string]any{"name": "近视", "date": "2010-09-01", "note": "配镜矫正"}}},
		{"health.vaccination", []any{map[string]any{"name": "新冠疫苗", "date": "2021-05-20", "note": "三针已完成"}}},

		// contact & social
		{"contact_social.phone", "13805710000"},
		{"contact_social.email", "lin.zhiyao@example.com"},
		{"contact_social.address", "杭州市西湖区文三路 128 号 3 幢 502"},
		{"contact_social.hometown_address", "杭州市余杭区仓前街道"},
		{"contact_social.emergency_contact", "林建国"},
		{"contact_social.emergency_phone", "13905719999"},
		{"contact_social.wechat", "zhiyao_lin"},
		{"contact_social.qq", "87001234"},
		{"contact_social.relationship_status", "单身"},
		{"contact_social.social_accounts", []any{
			map[string]any{"platform": "微博", "username": "@知遥", "note": ""},
			map[string]any{"platform": "豆瓣", "username": "zhiyao", "note": "书影音记录"},
		}},
		{"contact_social.family_members", []any{
			map[string]any{"name": "林建国", "relation": "父亲", "phone": "13905719999", "birthday": "1970-03-02"},
			map[string]any{"name": "周秀兰", "relation": "母亲", "phone": "13805718888", "birthday": "1972-08-19"},
		}},
		{"contact_social.parents", []any{
			map[string]any{"name": "林建国", "relation": "父亲"},
			map[string]any{"name": "周秀兰", "relation": "母亲"},
		}},
		{"contact_social.friends", []any{
			map[string]any{"name": "沈星", "relation": "大学好友", "phone": "13705712222", "birthday": "1998-04-11"},
		}},

		// education & career
		{"education_career.education_level", "本科"},
		{"education_career.school", "浙江大学"},
		{"education_career.major", "计算机科学与技术"},
		{"education_career.graduation_date", "2020-06-30"},
		{"education_career.employer", "杭州云栖科技有限公司"},
		{"education_career.job_title", "后端工程师"},
		{"education_career.industry", "互联网"},
		{"education_career.work_start_date", "2020-07-15"},
		{"education_career.salary", 22000},
		{"education_career.career_goal", "成为独立产品开发者"},
		{"education_career.certificates", []any{map[string]any{"name": "英语六级", "issuer": "教育部考试中心", "date": "2018-12-01"}}},
		{"education_career.languages", []any{
			map[string]any{"name": "中文", "level": "母语"},
			map[string]any{"name": "英语", "level": "流利"},
			map[string]any{"name": "日语", "level": "入门"},
		}},
		{"education_career.skills", []any{
			map[string]any{"name": "Go", "level": "熟练"},
			map[string]any{"name": "TypeScript", "level": "熟练"},
			map[string]any{"name": "产品设计", "level": "熟悉"},
		}},

		// housing
		{"housing.housing_type", "整租"},
		{"housing.current_address", "杭州市西湖区文三路 128 号 3 幢 502"},
		{"housing.rent_monthly", 3200},
		{"housing.rent_deposit", 6400},
		{"housing.lease_start", "2026-01-01"},
		{"housing.lease_end", "2027-01-01"},
		{"housing.landlord", "王先生"},
		{"housing.utilities", 280},
		{"housing.property_fee", 80},
		{"housing.internet_fee", 90},
		{"housing.commute_time", 35},
		{"housing.commute_method", "地铁"},

		// assets
		{"assets.cash", 1800},
		{"assets.bank_deposit", 86000},
		{"assets.wealth_management", 45000},
		{"assets.stocks", 32000},
		{"assets.funds", 28000},
		{"assets.crypto", 4500},
		{"assets.phone", map[string]any{"device_type": "手机", "brand_model": "iPhone 16 Pro", "purchase_date": "2025-10-01", "purchase_price": 8999, "current_value": 6200}},
		{"assets.laptop", map[string]any{"device_type": "笔记本", "brand_model": "MacBook Air M3", "purchase_date": "2024-03-10", "purchase_price": 9499, "current_value": 5800}},
		{"assets.electronics", []any{
			map[string]any{"device_type": "手机", "brand_model": "iPhone 16 Pro", "purchase_date": "2025-10-01", "purchase_price": 8999, "current_value": 6200, "warranty_until": "2027-10-01"},
			map[string]any{"device_type": "相机", "brand_model": "富士 X-T30 II", "purchase_date": "2023-06-18", "purchase_price": 6799, "current_value": 4300, "warranty_until": "2026-12-31"},
		}},
		{"assets.receivables", 3000},
		{"assets.deposits", 6400},
		{"assets.valuables", []any{map[string]any{"name": "外婆的玉镯", "value": 12000, "note": "传家宝"}}},

		// liabilities & expenses
		{"liabilities_expenses.credit_card_debt", 2500},
		{"liabilities_expenses.credit_limit", 50000},
		{"liabilities_expenses.rent_expense", 3200},
		{"liabilities_expenses.food_expense", 1600},
		{"liabilities_expenses.transport_expense", 350},
		{"liabilities_expenses.communication_expense", 120},
		{"liabilities_expenses.utilities_expense", 280},
		{"liabilities_expenses.medical_expense", 100},
		{"liabilities_expenses.education_expense", 200},
		{"liabilities_expenses.entertainment_expense", 450},
		{"liabilities_expenses.insurance_expense", 210},
		{"liabilities_expenses.gift_expense", 200},

		// income
		{"income_cashflow.salary_income", 22000},
		{"income_cashflow.part_time_income", 1500},
		{"income_cashflow.investment_income", 420},
		{"income_cashflow.monthly_income", 23920},
		{"income_cashflow.annual_income", 287040},
		{"income_cashflow.savings_rate", 0.42},
		{"income_cashflow.budget", 8500},
		{"income_cashflow.cash_flow", 11630},

		// legal & insurance
		{"legal_insurance.passport", "E12345678"},
		{"legal_insurance.driver_license", "330102199806150028"},
		{"legal_insurance.social_security_card", "330102199806150028"},
		{"legal_insurance.medical_insurance", "已参保"},
		{"legal_insurance.commercial_insurance", []any{map[string]any{"insurer": "平安保险", "type": "重疾险", "policyNo": "P2023001", "premium": 3200, "expiry": "2050-06-01"}}},
		{"legal_insurance.contracts", []any{map[string]any{"name": "房屋租赁合同", "party": "王先生", "date": "2026-01-01"}}},
		{"legal_insurance.will", "无"},
		{"legal_insurance.tax_record", []any{map[string]any{"year": "2025", "amount": 8600}}},

		// digital assets
		{"digital_assets.accounts", []any{
			map[string]any{"name": "GitHub", "username": "zhiyao"},
			map[string]any{"name": "Google", "username": "lin.zhiyao@example.com"},
		}},
		{"digital_assets.password_manager", "Bitwarden"},
		{"digital_assets.cloud_storage", []any{map[string]any{"name": "iCloud", "account": "lin.zhiyao@example.com", "note": "200GB 套餐"}}},
		{"digital_assets.subscriptions", []any{
			map[string]any{"name": "Spotify", "fee": 11, "cycle": "月", "renewDate": "2027-01-05"},
			map[string]any{"name": "iCloud+ 200GB", "fee": 21, "cycle": "月", "renewDate": "2027-01-02"},
		}},
		{"digital_assets.domains", []any{map[string]any{"name": "zhiyao.dev", "url": "", "expiry": "2027-08-12"}}},
		{"digital_assets.websites", []any{map[string]any{"name": "个人博客", "url": "https://zhiyao.dev"}}},
		{"digital_assets.backup_status", "已备份"},
		{"digital_assets.data_export", "2026-12-01"},
		{"digital_assets.device_list", []any{
			map[string]any{"device_type": "手机", "brand_model": "iPhone 16 Pro", "purchase_date": "2025-10-01", "current_value": 6200},
			map[string]any{"device_type": "笔记本", "brand_model": "MacBook Air M3", "purchase_date": "2024-03-10", "current_value": 5800},
		}},

		// habits
		{"habits_interests.hobbies", []any{"摄影", "徒步", "手冲咖啡"}},
		{"habits_interests.reading", []any{map[string]any{"title": "置身事内", "author": "兰小欢", "status": "在读"}}},
		{"habits_interests.travel_history", []any{
			map[string]any{"place": "京都", "date": "2025-04-02"},
			map[string]any{"place": "大理", "date": "2026-08-15"},
		}},
		{"habits_interests.pets", []any{map[string]any{"name": "豆豆", "species": "柴犬", "birthday": "2022-05-20"}}},
		{"habits_interests.sports", []any{map[string]any{"name": "跑步", "frequency": "每周 3 次"}}},
		{"habits_interests.music", []any{map[string]any{"name": "坂本龙一", "note": "安静工作时听"}}},
		{"habits_interests.movies", []any{map[string]any{"name": "海上钢琴师"}}},
		{"habits_interests.daily_routine", map[string]any{"wake": "07:20", "sleep": "23:40"}},
		{"habits_interests.personal_goal", "保持健康，每年完成一个新作品"},
		{"habits_interests.annual_plan", []any{map[string]any{"title": "读完 24 本书", "status": "进行中"}}},
		{"habits_interests.habit_tracking", []any{map[string]any{"name": "早起", "streak": 12}}},
		{"habits_interests.mood", "平稳"},

		// security & privacy
		{"security_privacy.data_sensitivity", "internal"},
		{"security_privacy.encryption", "AES-256-GCM"},
		{"security_privacy.backup_frequency", "每周"},
		{"security_privacy.emergency_plan", "联系紧急联系人林建国"},
		{"security_privacy.trusted_contacts", []any{map[string]any{"name": "林建国", "relation": "父亲", "phone": "13905719999"}}},

		// Hippocampus extras
		{"credentials.items", []any{map[string]any{"service": "GitHub", "url": "https://github.com", "username": "zhiyao", "password": "HippoDemo#2026", "note": "主账号"}}},
		{"reminders.items", []any{
			map[string]any{"name": "护照到期", "date": "2026-12-30", "note": "需换证"},
			map[string]any{"name": "租约到期", "date": "2027-01-01", "note": "提前两个月谈续租"},
			map[string]any{"name": "域名 zhiyao.dev 续费", "date": "2027-08-12"},
		}},
		{"documents.files", []any{map[string]any{"name": "身份证扫描件.pdf", "fileId": fileID, "size": 44, "addedAt": now, "note": "正反面"}}},
	}

	failed := 0
	for _, it := range items {
		if _, err := v.SetField(it.id, it.val, "user"); err != nil {
			log.Printf("set %s: %v", it.id, err)
			failed++
		}
	}
	st := v.Status()
	fmt.Printf("seeded %d fields (failed %d), vault now has %d fields unlocked=%v\n", len(items)-failed, failed, st.FieldCount, st.Unlocked)
}
