package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"runtime"
	"strings"
	"time"

	aipkg "hippocampus/internal/ai"
	"hippocampus/internal/dict"
	"hippocampus/internal/secure"
	"hippocampus/internal/vault"
)

const appVersion = "0.1.0"

// ---- shared service types -------------------------------------------------

// Proposal is one field update suggested by the AI, shown as a diff before
// the user confirms it.
type Proposal struct {
	Field       string `json:"field"`
	Label       string `json:"label"`
	Category    string `json:"category"`
	Sensitivity string `json:"sensitivity"`
	HasOld      bool   `json:"hasOld"`
	Old         any    `json:"old"`
	New         any    `json:"new"`
	Hidden      bool   `json:"hidden"` // old value is sensitive and not shown
	Note        string `json:"note,omitempty"`
}

// ChatResult is the outcome of an AI chat turn.
type ChatResult struct {
	Reply     string     `json:"reply"`
	Proposals []Proposal `json:"proposals"`
}

// ApplyResult lists what was written.
type ApplyResult struct {
	Applied []string `json:"applied"`
	Failed  []string `json:"failed"`
	Error   string   `json:"error,omitempty"`
}

// AppInfoView describes the running environment.
type AppInfoView struct {
	OS         string `json:"os"`
	Arch       string `json:"arch"`
	GoVersion  string `json:"goVersion"`
	AppVersion string `json:"appVersion"`
	Mode       string `json:"mode"`
	DataDir    string `json:"dataDir"`
}

// AttachmentInfo describes a stored encrypted attachment.
type AttachmentInfo struct {
	FileID string `json:"fileId"`
	Name   string `json:"name"`
	Size   int    `json:"size"`
}

// AttachmentBlob carries an attachment's bytes for download.
type AttachmentBlob struct {
	Name    string `json:"name"`
	DataB64 string `json:"dataB64"`
}

// ---- Vault service --------------------------------------------------------

// Vault is the lock/setup/session service bound to the frontend.
type Vault struct {
	v *vault.Vault
}

// Status reports whether a vault exists and whether it is unlocked.
func (s *Vault) Status() vault.VaultStatus { return s.v.Status() }

// Setup creates the vault with a master password and returns the recovery code.
func (s *Vault) Setup(password string) (string, error) { return s.v.Setup(password) }

// Unlock opens the vault.
func (s *Vault) Unlock(password string) error { return s.v.Unlock(password) }

// Lock closes the vault and wipes keys from memory.
func (s *Vault) Lock() { s.v.Lock() }

// Reauth verifies the master password again and enables highly_sensitive
// access for a short time window.
func (s *Vault) Reauth(password string) error { return s.v.Reauth(password) }

// Touch refreshes the idle timer.
func (s *Vault) Touch() { s.v.Touch() }

// Settings returns the vault settings.
func (s *Vault) Settings() vault.Settings { return s.v.GetSettings() }

// SetSettings updates the vault settings.
func (s *Vault) SetSettings(st vault.Settings) error { return s.v.SetSettings(st) }

// ChangePassword changes the master password and returns a new recovery code.
func (s *Vault) ChangePassword(oldPw, newPw string) (string, error) {
	return s.v.ChangePassword(oldPw, newPw)
}

// ResetWithRecovery resets the master password with a recovery code.
func (s *Vault) ResetWithRecovery(code, newPw string) (string, error) {
	return s.v.ResetWithRecovery(code, newPw)
}

// ---- Data service ---------------------------------------------------------

// Data is the field store service bound to the frontend.
type Data struct {
	v *vault.Vault
}

// Schema returns the full field schema (built-in + custom).
func (s *Data) Schema() []dict.CategoryDef { return s.v.Schema() }

// List returns every field with its state; sensitive values stay masked.
func (s *Data) List() ([]vault.FieldView, error) { return s.v.List() }

// SetField writes a field value.
func (s *Data) SetField(id string, value any, source string) (vault.FieldView, error) {
	return s.v.SetField(id, value, source)
}

// DeleteField clears a field.
func (s *Data) DeleteField(id string) (vault.FieldView, error) {
	return s.v.SetField(id, nil, "user")
}

// Reveal decrypts one field. highly_sensitive fields need a recent Reauth.
func (s *Data) Reveal(id string) (any, error) { return s.v.Reveal(id) }

// AddCustomField adds a custom field to a category.
func (s *Data) AddCustomField(category, label, typ, sensitivity string) (vault.FieldView, error) {
	return s.v.AddCustomField(category, label, typ, sensitivity)
}

// AddCustomCategory adds a custom top-level category.
func (s *Data) AddCustomCategory(name string) (dict.CategoryDef, error) {
	return s.v.AddCustomCategory(name)
}

// History lists recent changes, newest first.
func (s *Data) History() ([]vault.HistoryView, error) { return s.v.History() }

// RevertHistory undoes a change.
func (s *Data) RevertHistory(id string) (vault.FieldView, error) {
	return s.v.RevertHistory(id)
}

// ExportBackup returns an encrypted backup file.
func (s *Data) ExportBackup(password string) (vault.BackupBlob, error) {
	return s.v.ExportBackup(password)
}

// ImportBackup replaces the vault from an encrypted backup file.
func (s *Data) ImportBackup(dataB64, password string) error {
	return s.v.ImportBackup(dataB64, password)
}

// ExportPlain returns a plaintext JSON export.
func (s *Data) ExportPlain(password string) (vault.BackupBlob, error) {
	return s.v.ExportPlain(password)
}

// SaveAttachment encrypts and stores an attachment (max 20 MB), returning
// its id.
func (s *Data) SaveAttachment(name, dataB64 string) (AttachmentInfo, error) {
	raw, err := secure.B64Dec(strings.TrimSpace(dataB64))
	if err != nil {
		return AttachmentInfo{}, errors.New("bad_attachment")
	}
	if len(raw) > 20<<20 {
		return AttachmentInfo{}, errors.New("attachment_too_large")
	}
	id, err := s.v.SaveAttachment(name, raw)
	if err != nil {
		return AttachmentInfo{}, err
	}
	return AttachmentInfo{FileID: id, Name: name, Size: len(raw)}, nil
}

// ReadAttachment returns an attachment's decrypted bytes.
func (s *Data) ReadAttachment(fileID string) (AttachmentBlob, error) {
	name, raw, err := s.v.ReadAttachment(fileID)
	if err != nil {
		return AttachmentBlob{}, err
	}
	return AttachmentBlob{Name: name, DataB64: secure.B64(raw)}, nil
}

// DeleteAttachment removes a stored attachment.
func (s *Data) DeleteAttachment(fileID string) error { return s.v.DeleteAttachment(fileID) }

// ---- AI service -----------------------------------------------------------

// AI is the assistant service bound to the frontend.
type AI struct {
	v *vault.Vault
}

// Providers lists supported AI providers and their defaults.
func (s *AI) Providers() []aipkg.ProviderInfo { return aipkg.Providers() }

// Config returns the AI configuration (key never leaves Go).
func (s *AI) Config() (vault.AIConfigView, error) { return s.v.AIConfigView() }

// SetConfig updates the AI configuration.
func (s *AI) SetConfig(provider, baseURL, model, apiKey string, clearKey bool) error {
	return s.v.SetAIConfig(provider, baseURL, model, apiKey, clearKey)
}

// Test sends a tiny request to check the configuration.
func (s *AI) Test() (string, error) {
	provider, baseURL, model, key, err := s.v.AIKey()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	return aipkg.Chat(ctx, aipkg.Config{Provider: provider, BaseURL: baseURL, Model: model, APIKey: key},
		"你是连通性测试助手，只回复两个字母：OK", []aipkg.Message{{Role: "user", Content: "ping"}})
}

// History returns the stored conversation.
func (s *AI) History() ([]vault.ChatMessage, error) { return s.v.Chat() }

// ClearHistory removes the stored conversation.
func (s *AI) ClearHistory() error { return s.v.SetChat(nil) }

// Chat sends a user message to the model with sensitive values redacted and
// returns the reply plus proposed field updates (not yet written).
func (s *AI) Chat(message string) (ChatResult, error) {
	message = strings.TrimSpace(message)
	if message == "" {
		return ChatResult{}, errors.New("empty_message")
	}
	provider, baseURL, model, key, err := s.v.AIKey()
	if err != nil {
		return ChatResult{}, err
	}
	if strings.TrimSpace(key) == "" {
		return ChatResult{}, errors.New("ai_not_configured")
	}
	system, err := s.buildPrompt()
	if err != nil {
		return ChatResult{}, err
	}
	history, _ := s.v.Chat()
	msgs := make([]aipkg.Message, 0, 16)
	start := 0
	if len(history) > 12 {
		start = len(history) - 12
	}
	for _, m := range history[start:] {
		msgs = append(msgs, aipkg.Message{Role: m.Role, Content: m.Content})
	}
	msgs = append(msgs, aipkg.Message{Role: "user", Content: message})

	ctx, cancel := context.WithTimeout(context.Background(), 110*time.Second)
	defer cancel()
	raw, err := aipkg.Chat(ctx, aipkg.Config{Provider: provider, BaseURL: baseURL, Model: model, APIKey: key}, system, msgs)
	if err != nil {
		return ChatResult{}, err
	}
	res := s.parseReply(raw)

	// persist the conversation (redacted text only)
	now := time.Now().Format(time.RFC3339)
	history = append(history,
		vault.ChatMessage{Role: "user", Content: message, At: now},
		vault.ChatMessage{Role: "assistant", Content: res.Reply, At: now},
	)
	if len(history) > 60 {
		history = history[len(history)-60:]
	}
	_ = s.v.SetChat(history)
	return res, nil
}

type aiReplyJSON struct {
	Reply   string `json:"reply"`
	Updates []struct {
		Field  string          `json:"field"`
		Value  json.RawMessage `json:"value"`
		Action string          `json:"action"`
	} `json:"updates"`
}

var placeholderRe = regexp.MustCompile(`«F:([A-Za-z0-9_.]+)»`)

func (s *AI) parseReply(raw string) ChatResult {
	out := ChatResult{Reply: strings.TrimSpace(raw)}
	jsonRaw, err := aipkg.ExtractJSON(raw)
	if err != nil {
		return out
	}
	var rep aiReplyJSON
	if err := json.Unmarshal(jsonRaw, &rep); err != nil {
		return out
	}
	reply := rep.Reply
	// Replace hidden placeholders the model may echo with a human label.
	reply = placeholderRe.ReplaceAllStringFunc(reply, func(tok string) string {
		m := placeholderRe.FindStringSubmatch(tok)
		if len(m) == 2 {
			if def, ok := dict.FieldFromMerged(s.v.Schema(), m[1]); ok {
				return "〔" + def.Label + "：已隐藏〕"
			}
		}
		return "〔已隐藏〕"
	})
	out.Reply = strings.TrimSpace(reply)
	if out.Reply == "" {
		out.Reply = "已整理好要写入的更新，确认后生效。"
	}
	seen := map[string]bool{}
	for _, u := range rep.Updates {
		if u.Field == "" || seen[u.Field] {
			continue
		}
		def, ok := dict.FieldFromMerged(s.v.Schema(), u.Field)
		if !ok {
			continue
		}
		var newVal any
		if strings.EqualFold(u.Action, "clear") || len(u.Value) == 0 || string(u.Value) == "null" {
			newVal = nil
		} else {
			if err := json.Unmarshal(u.Value, &newVal); err != nil {
				continue
			}
		}
		oldVal, hasOld, err := s.v.PreviewValue(u.Field)
		if err != nil {
			continue
		}
		seen[u.Field] = true
		out.Proposals = append(out.Proposals, Proposal{
			Field:       def.ID,
			Label:       def.Label,
			Category:    def.Category,
			Sensitivity: def.Sensitivity,
			HasOld:      hasOld,
			Old:         oldVal,
			New:         newVal,
			Hidden:      dict.IsSensitive(def.Sensitivity),
		})
	}
	return out
}

// Apply writes the proposals the user confirmed.
func (s *AI) Apply(proposals []Proposal) (ApplyResult, error) {
	res := ApplyResult{Applied: []string{}, Failed: []string{}}
	for _, p := range proposals {
		if _, err := s.v.SetField(p.Field, p.New, "ai"); err != nil {
			if errors.Is(err, vault.ErrReauthRequired) {
				return res, vault.ErrReauthRequired
			}
			if errors.Is(err, vault.ErrLocked) {
				return res, vault.ErrLocked
			}
			res.Failed = append(res.Failed, p.Field)
			continue
		}
		res.Applied = append(res.Applied, p.Field)
	}
	return res, nil
}

// buildPrompt renders the field dictionary and the current (redacted) values
// into the system prompt.
func (s *AI) buildPrompt() (string, error) {
	schema := s.v.Schema()
	views, err := s.v.List()
	if err != nil {
		return "", err
	}
	byID := map[string]vault.FieldView{}
	for _, vw := range views {
		byID[vw.ID] = vw
	}
	var b strings.Builder
	now := time.Now()
	b.WriteString("你是「Hippocampus」个人档案库的录入助手。用户会用自然语言告诉你关于他自己的信息，你要从中提取出需要写入的字段更新。\n\n")
	weekdays := []string{"日", "一", "二", "三", "四", "五", "六"}
	b.WriteString("今天是 " + now.Format("2006-01-02") + "（星期" + weekdays[int(now.Weekday())] + "）。\n\n")
	b.WriteString("## 字段字典（每行：字段ID | 名称 | 类型 | 敏感级别）\n")
	for _, c := range schema {
		for _, f := range c.Fields {
			b.WriteString(fmt.Sprintf("%s | %s | %s | %s\n", f.ID, f.Label, f.Type, f.Sensitivity))
		}
	}
	b.WriteString("\n## 当前已填写的信息（«F:ID» 表示该敏感字段有值但你看不到）\n")
	hasAny := false
	for _, vw := range views {
		if !vw.Filled {
			continue
		}
		hasAny = true
		if vw.Masked != "" {
			b.WriteString(fmt.Sprintf("%s = «F:%s»\n", vw.ID, vw.ID))
			continue
		}
		raw, _ := json.Marshal(vw.Value)
		text := string(raw)
		if r := []rune(text); len(r) > 200 {
			text = string(r[:200]) + "…"
		}
		b.WriteString(fmt.Sprintf("%s = %s\n", vw.ID, text))
	}
	if !hasAny {
		b.WriteString("（暂无）\n")
	}
	b.WriteString(`
## 输出规则（必须遵守）
1. 只输出一个 JSON 对象，不要 Markdown 代码块，不要多余文字。格式：
   {"reply":"给用户的简短中文回复", "updates":[{"field":"字段ID","value":新值}]}
2. 只有信息确实来自用户的话才写入 updates；不要编造、不要猜测。字段含义不清或信息不足时，在 reply 里追问，updates 为空数组。
3. 类型必须匹配：number 用数字（不带单位），boolean 用 true/false，date 用 "YYYY-MM-DD"，array 用数组，object 用对象。
4. 数组/对象类型的字段，value 必须是完整的新值。如果该字段当前是 «F:ID» 这样的隐藏占位符，不要更新它，在 reply 里说明该字段敏感、需要用户手动修改。
5. 敏感级别为 sensitive 或 highly_sensitive 的字段可以更新（比如用户直接告诉你手机号），但 reply 里不要复述敏感内容本身。
6. 要清空某个字段时用 {"field":"字段ID","action":"clear"}。
7. reply 用中文，语气自然简短（1-3 句）。
`)
	return b.String(), nil
}

// ---- AppInfo service ------------------------------------------------------

// AppInfo exposes environment information to the frontend.
type AppInfo struct {
	mode    string
	dataDir string
}

// Info returns environment details.
func (a *AppInfo) Info() AppInfoView {
	return AppInfoView{
		OS:         runtime.GOOS,
		Arch:       runtime.GOARCH,
		GoVersion:  runtime.Version(),
		AppVersion: appVersion,
		Mode:       a.mode,
		DataDir:    a.dataDir,
	}
}

// defaultDataDir picks the vault directory when running outside MyGo.
func defaultDataDir() string {
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return home + string(os.PathSeparator) + ".hippocampus"
	}
	return ".hippocampus"
}
