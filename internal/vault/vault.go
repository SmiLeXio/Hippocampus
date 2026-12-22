// Package vault implements the encrypted personal-data store.
//
// Everything sensitive lives in one vault file. Field values are encrypted
// individually with AES-256-GCM:
//
//	master password --argon2id--> KEK --wraps--> DEK (data key)  -> internal/sensitive/public fields
//	                                          \--> HSK (high key) -> highly_sensitive fields
//
// The high key is only unwrapped after an explicit re-authentication and is
// kept in memory for a short TTL. A recovery code (120 bits) wraps DEK and HSK
// so a forgotten master password can be reset without losing data.
package vault

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"hippocampus/internal/dict"
	"hippocampus/internal/secure"
)

var (
	ErrLocked             = errors.New("locked")
	ErrReauthRequired     = errors.New("reauth_required")
	ErrWrongPassword      = errors.New("wrong_password")
	ErrNotInitialized     = errors.New("not_initialized")
	ErrAlreadyInitialized = errors.New("already_initialized")
	ErrTooShort           = errors.New("password_too_short")
	ErrBadRecovery        = errors.New("bad_recovery_code")
	ErrBadBackup          = errors.New("bad_backup_file")
	ErrUnknownField       = errors.New("unknown_field")
	ErrBadValue           = errors.New("bad_value")
)

const (
	checkPlain      = "hippocampus.vault.v1"
	aadCheck        = "hippocampus.check"
	aadDataKey      = "hippocampus.dek"
	aadHighKey      = "hippocampus.hsk"
	aadRecoveryDEK  = "hippocampus.recovery.dek"
	aadRecoveryHSK  = "hippocampus.recovery.hsk"
	aadFieldPrefix  = "hippocampus.field:"
	aadAIKey        = "hippocampus.ai.key"
	aadChat         = "hippocampus.chat"
	aadBackup       = "hippocampus.backup.v1"
	backupMagic     = "HIPPOCAMPUS-BACKUP"
	backupVersion   = 1
	minPasswordLen  = 8
	minBackupPass   = 6
	maxHistoryItems = 500
)

// Settings are user preferences stored inside the vault.
type Settings struct {
	AutoLockMinutes       int    `json:"autoLockMinutes"`
	LockOnBlur            bool   `json:"lockOnBlur"`
	MaskSensitive         bool   `json:"maskSensitive"`
	ClearClipboardSeconds int    `json:"clearClipboardSeconds"`
	HighRevealTTLSeconds  int    `json:"highRevealTTLSeconds"`
	ReducedMotion         bool   `json:"reducedMotion"`
	Language              string `json:"language"`
}

// DefaultSettings returns the defaults agreed with the owner.
func DefaultSettings() Settings {
	return Settings{
		AutoLockMinutes:       5,
		LockOnBlur:            true,
		MaskSensitive:         true,
		ClearClipboardSeconds: 30,
		HighRevealTTLSeconds:  120,
		ReducedMotion:         false,
		Language:              "zh",
	}
}

// FieldRecord is one encrypted field value stored in the vault file.
type FieldRecord struct {
	CT   string `json:"ct"`
	Tier string `json:"tier"`
	At   string `json:"at"`
}

// RecoveryBlock wraps the data/high keys with a recovery code.
type RecoveryBlock struct {
	KDF     secure.KDFParams `json:"kdf"`
	DataKey string           `json:"dataKey"`
	HighKey string           `json:"highKey"`
}

// AIConfig is the AI provider configuration; the API key is sealed.
type AIConfig struct {
	Provider string `json:"provider"`
	BaseURL  string `json:"baseUrl"`
	Model    string `json:"model"`
	KeyCT    string `json:"keyCt,omitempty"`
}

// HistoryRecord is one change to the vault, kept for audit and undo.
type HistoryRecord struct {
	ID         string `json:"id"`
	At         string `json:"at"`
	Field      string `json:"field"`
	Label      string `json:"label"`
	Op         string `json:"op"`     // set | clear | revert
	Source     string `json:"source"` // user | ai | revert
	Sensitive  bool   `json:"sensitive"`
	OldPreview string `json:"oldPreview,omitempty"`
	NewPreview string `json:"newPreview,omitempty"`
	OldCT      string `json:"oldCt,omitempty"`
	NewCT      string `json:"newCt,omitempty"`
}

// ChatMessage is one message of the AI assistant conversation.
type ChatMessage struct {
	Role    string `json:"role"` // user | assistant
	Content string `json:"content"`
	At      string `json:"at"`
}

// File is the on-disk layout of vault.dat.
type File struct {
	Version   int                    `json:"version"`
	CreatedAt string                 `json:"createdAt"`
	UpdatedAt string                 `json:"updatedAt"`
	KDF       secure.KDFParams       `json:"kdf"`
	Check     string                 `json:"check"`
	DataKey   string                 `json:"dataKey"`
	HighKey   string                 `json:"highKey"`
	Recovery  *RecoveryBlock         `json:"recovery,omitempty"`
	Settings  Settings               `json:"settings"`
	AI        AIConfig               `json:"ai"`
	Fields    map[string]FieldRecord `json:"fields"`
	Custom    []dict.CategoryDef     `json:"custom,omitempty"`
	History   []HistoryRecord        `json:"history,omitempty"`
	ChatCT    string                 `json:"chat,omitempty"`
}

// VaultStatus is what the UI needs to decide which screen to show.
type VaultStatus struct {
	Exists        bool     `json:"exists"`
	Unlocked      bool     `json:"unlocked"`
	HighAvailable bool     `json:"highAvailable"`
	HighUntil     string   `json:"highUntil,omitempty"`
	DataDir       string   `json:"dataDir"`
	CreatedAt     string   `json:"createdAt,omitempty"`
	UpdatedAt     string   `json:"updatedAt,omitempty"`
	Settings      Settings `json:"settings"`
	FieldCount    int      `json:"fieldCount"`
}

// FieldView is a field as the UI sees it. Sensitive values are never included
// unless the caller revealed them explicitly; Masked carries placeholder
// characters instead.
type FieldView struct {
	ID          string `json:"id"`
	Category    string `json:"category"`
	Label       string `json:"label"`
	Type        string `json:"type"`
	Sensitivity string `json:"sensitivity"`
	Filled      bool   `json:"filled"`
	Value       any    `json:"value"`
	Masked      string `json:"masked,omitempty"`
	UpdatedAt   string `json:"updatedAt,omitempty"`
	Custom      bool   `json:"custom,omitempty"`
}

// HistoryView is a history record as the UI sees it (no ciphertext).
type HistoryView struct {
	ID        string `json:"id"`
	At        string `json:"at"`
	Field     string `json:"field"`
	Label     string `json:"label"`
	Op        string `json:"op"`
	Source    string `json:"source"`
	Sensitive bool   `json:"sensitive"`
	Old       string `json:"old,omitempty"`
	New       string `json:"new,omitempty"`
}

// BackupBlob is an exported file to hand to the user.
type BackupBlob struct {
	Filename string `json:"filename"`
	DataB64  string `json:"dataB64"`
	Size     int    `json:"size"`
}

// AIConfigView is the AI config as the UI sees it (key never returned).
type AIConfigView struct {
	Provider string `json:"provider"`
	BaseURL  string `json:"baseUrl"`
	Model    string `json:"model"`
	HasKey   bool   `json:"hasKey"`
	KeyHint  string `json:"keyHint"`
}

// Vault is the runtime state of an unlocked (or locked) store.
type Vault struct {
	mu         sync.Mutex
	path       string
	dict       *dict.Dict
	f          *File
	exists     bool
	unlocked   bool
	dek        []byte
	hsk        []byte
	hskUntil   time.Time
	lastActive time.Time
}

// Open loads the vault file at path (if it exists). It starts locked.
func Open(path string, d *dict.Dict) (*Vault, error) {
	v := &Vault{path: path, dict: d}
	if err := v.load(); err != nil {
		return nil, err
	}
	return v, nil
}

func (v *Vault) load() error {
	raw, err := os.ReadFile(v.path)
	if errors.Is(err, os.ErrNotExist) {
		v.exists = false
		v.f = nil
		return nil
	}
	if err != nil {
		return err
	}
	var f File
	if err := json.Unmarshal(raw, &f); err != nil {
		return fmt.Errorf("vault file corrupted: %w", err)
	}
	if f.Fields == nil {
		f.Fields = map[string]FieldRecord{}
	}
	v.f = &f
	v.exists = true
	if f.Settings == (Settings{}) {
		f.Settings = DefaultSettings()
	}
	return nil
}

func (v *Vault) saveLocked() error {
	if v.f == nil {
		return nil
	}
	v.f.UpdatedAt = nowISO()
	raw, err := json.MarshalIndent(v.f, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(v.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp := v.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, v.path)
}

func nowISO() string { return time.Now().Format(time.RFC3339) }

func zero(b []byte) {
	for i := range b {
		b[i] = 0
	}
}

// Status reports the current lock state without needing the lock open.
func (v *Vault) Status() VaultStatus {
	v.mu.Lock()
	defer v.mu.Unlock()
	st := VaultStatus{
		Exists:   v.exists,
		Unlocked: v.unlocked,
		DataDir:  filepath.Dir(v.path),
		Settings: DefaultSettings(),
	}
	if v.f != nil {
		st.CreatedAt = v.f.CreatedAt
		st.UpdatedAt = v.f.UpdatedAt
		st.Settings = v.f.Settings
		st.FieldCount = len(v.f.Fields)
	}
	if v.unlocked {
		if v.hsk != nil && time.Now().Before(v.hskUntil) {
			st.HighAvailable = true
			st.HighUntil = v.hskUntil.Format(time.RFC3339)
		}
		// surface expiry of the auto lock window
		if v.f.Settings.AutoLockMinutes > 0 && time.Since(v.lastActive) > time.Duration(v.f.Settings.AutoLockMinutes)*time.Minute {
			v.lockLocked()
			st.Unlocked = false
			st.HighAvailable = false
			st.HighUntil = ""
		}
	}
	return st
}

// Setup creates a brand-new vault and returns the recovery code (show once).
func (v *Vault) Setup(password string) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.exists {
		return "", ErrAlreadyInitialized
	}
	if len([]rune(password)) < minPasswordLen {
		return "", ErrTooShort
	}
	kdf := secure.DefaultKDF()
	kek, err := kdf.Derive(password)
	if err != nil {
		return "", err
	}
	dek := secure.RandomKey()
	hsk := secure.RandomKey()
	check, err := secure.Seal(kek, []byte(checkPlain), aadCheck)
	if err != nil {
		return "", err
	}
	dataKey, err := secure.Seal(kek, dek, aadDataKey)
	if err != nil {
		return "", err
	}
	highKey, err := secure.Seal(kek, hsk, aadHighKey)
	if err != nil {
		return "", err
	}
	recCode, recBlock, err := newRecoveryBlock(dek, hsk)
	if err != nil {
		return "", err
	}
	now := nowISO()
	f := &File{
		Version:   1,
		CreatedAt: now,
		UpdatedAt: now,
		KDF:       kdf,
		Check:     check,
		DataKey:   dataKey,
		HighKey:   highKey,
		Recovery:  recBlock,
		Settings:  DefaultSettings(),
		AI:        AIConfig{Provider: "deepseek", Model: "deepseek-chat"},
		Fields:    map[string]FieldRecord{},
	}
	v.f = f
	v.exists = true
	if err := v.saveLocked(); err != nil {
		return "", err
	}
	v.unlocked = true
	v.dek = dek
	v.hsk = nil // high key requires an explicit Reauth
	v.lastActive = time.Now()
	zero(kek)
	zero(hsk)
	return recCode, nil
}

func newRecoveryBlock(dek, hsk []byte) (string, *RecoveryBlock, error) {
	code := secure.NewRecoveryCode()
	kdf := secure.DefaultKDF()
	rk, err := kdf.Derive(secure.NormalizeRecovery(code))
	if err != nil {
		return "", nil, err
	}
	dk, err := secure.Seal(rk, dek, aadRecoveryDEK)
	if err != nil {
		return "", nil, err
	}
	hk, err := secure.Seal(rk, hsk, aadRecoveryHSK)
	if err != nil {
		return "", nil, err
	}
	zero(rk)
	return code, &RecoveryBlock{KDF: kdf, DataKey: dk, HighKey: hk}, nil
}

// Unlock opens the vault with the master password.
func (v *Vault) Unlock(password string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.load(); err != nil {
		return err
	}
	if !v.exists || v.f == nil {
		return ErrNotInitialized
	}
	kek, err := v.f.KDF.Derive(password)
	if err != nil {
		return err
	}
	defer zero(kek)
	plain, err := secure.Open(kek, v.f.Check, aadCheck)
	if err != nil || string(plain) != checkPlain {
		return ErrWrongPassword
	}
	dek, err := secure.Open(kek, v.f.DataKey, aadDataKey)
	if err != nil {
		return ErrWrongPassword
	}
	v.clearKeysLocked()
	v.dek = dek
	v.unlocked = true
	v.lastActive = time.Now()
	return nil
}

// Lock wipes all keys from memory.
func (v *Vault) Lock() {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.lockLocked()
}

func (v *Vault) lockLocked() {
	zero(v.dek)
	zero(v.hsk)
	v.dek = nil
	v.hsk = nil
	v.unlocked = false
	v.hskUntil = time.Time{}
}

func (v *Vault) clearKeysLocked() {
	zero(v.dek)
	zero(v.hsk)
	v.dek = nil
	v.hsk = nil
	v.hskUntil = time.Time{}
}

// Reauth re-verifies the master password and unwraps the high key for the
// configured TTL. Required before revealing or writing highly_sensitive data.
func (v *Vault) Reauth(password string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if !v.unlocked || v.f == nil {
		return ErrLocked
	}
	kek, err := v.f.KDF.Derive(password)
	if err != nil {
		return err
	}
	defer zero(kek)
	plain, err := secure.Open(kek, v.f.Check, aadCheck)
	if err != nil || string(plain) != checkPlain {
		return ErrWrongPassword
	}
	hsk, err := secure.Open(kek, v.f.HighKey, aadHighKey)
	if err != nil {
		return ErrWrongPassword
	}
	zero(v.hsk)
	v.hsk = hsk
	ttl := v.f.Settings.HighRevealTTLSeconds
	if ttl <= 0 {
		ttl = 120
	}
	v.hskUntil = time.Now().Add(time.Duration(ttl) * time.Second)
	v.lastActive = time.Now()
	return nil
}

// guardLocked enforces the idle auto-lock and refreshes the activity clock.
func (v *Vault) guardLocked() error {
	if !v.unlocked || v.dek == nil {
		return ErrLocked
	}
	if v.f.Settings.AutoLockMinutes > 0 && time.Since(v.lastActive) > time.Duration(v.f.Settings.AutoLockMinutes)*time.Minute {
		v.lockLocked()
		return ErrLocked
	}
	if v.hsk != nil && !time.Now().Before(v.hskUntil) {
		zero(v.hsk)
		v.hsk = nil
		v.hskUntil = time.Time{}
	}
	v.lastActive = time.Now()
	return nil
}

func (v *Vault) highReadyLocked() bool {
	if v.hsk == nil || !time.Now().Before(v.hskUntil) {
		return false
	}
	return true
}

// GetSettings returns the current settings.
func (v *Vault) GetSettings() Settings {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.f == nil {
		return DefaultSettings()
	}
	return v.f.Settings
}

// SetSettings replaces the settings while unlocked.
func (v *Vault) SetSettings(s Settings) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return err
	}
	if s.AutoLockMinutes < 0 {
		s.AutoLockMinutes = 0
	}
	if s.AutoLockMinutes > 240 {
		s.AutoLockMinutes = 240
	}
	if s.ClearClipboardSeconds < 0 {
		s.ClearClipboardSeconds = 0
	}
	if s.HighRevealTTLSeconds < 15 {
		s.HighRevealTTLSeconds = 15
	}
	if s.HighRevealTTLSeconds > 900 {
		s.HighRevealTTLSeconds = 900
	}
	if s.Language == "" {
		s.Language = "zh"
	}
	v.f.Settings = s
	return v.saveLocked()
}

// Touch refreshes the activity clock (called by the UI on user input).
func (v *Vault) Touch() {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.unlocked {
		v.lastActive = time.Now()
	}
}

// ChangePassword re-wraps the keys under a new master password and issues a
// fresh recovery code (the old one stops working).
func (v *Vault) ChangePassword(oldPw, newPw string) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return "", err
	}
	if len([]rune(newPw)) < minPasswordLen {
		return "", ErrTooShort
	}
	oldKEK, err := v.f.KDF.Derive(oldPw)
	if err != nil {
		return "", err
	}
	plain, err := secure.Open(oldKEK, v.f.Check, aadCheck)
	zero(oldKEK)
	if err != nil || string(plain) != checkPlain {
		return "", ErrWrongPassword
	}
	// The high key is needed to re-wrap it: require a recent re-auth, or
	// unwrap it now from the old password's KEK.
	var hsk []byte
	if v.highReadyLocked() {
		hsk = append([]byte(nil), v.hsk...)
	} else {
		oldKEK2, err := v.f.KDF.Derive(oldPw)
		if err != nil {
			return "", err
		}
		hsk, err = secure.Open(oldKEK2, v.f.HighKey, aadHighKey)
		zero(oldKEK2)
		if err != nil {
			return "", ErrWrongPassword
		}
	}
	defer zero(hsk)

	kdf := secure.DefaultKDF()
	kek, err := kdf.Derive(newPw)
	if err != nil {
		return "", err
	}
	defer zero(kek)
	check, err := secure.Seal(kek, []byte(checkPlain), aadCheck)
	if err != nil {
		return "", err
	}
	dataKey, err := secure.Seal(kek, v.dek, aadDataKey)
	if err != nil {
		return "", err
	}
	highKey, err := secure.Seal(kek, hsk, aadHighKey)
	if err != nil {
		return "", err
	}
	recCode, recBlock, err := newRecoveryBlock(v.dek, hsk)
	if err != nil {
		return "", err
	}
	v.f.KDF = kdf
	v.f.Check = check
	v.f.DataKey = dataKey
	v.f.HighKey = highKey
	v.f.Recovery = recBlock
	if err := v.saveLocked(); err != nil {
		return "", err
	}
	return recCode, nil
}

// ResetWithRecovery sets a new master password using the recovery code and
// returns a fresh recovery code.
func (v *Vault) ResetWithRecovery(code, newPw string) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.load(); err != nil {
		return "", err
	}
	if !v.exists || v.f == nil {
		return "", ErrNotInitialized
	}
	if len([]rune(newPw)) < minPasswordLen {
		return "", ErrTooShort
	}
	if v.f.Recovery == nil {
		return "", ErrBadRecovery
	}
	rk, err := v.f.Recovery.KDF.Derive(secure.NormalizeRecovery(code))
	if err != nil {
		return "", ErrBadRecovery
	}
	defer zero(rk)
	dek, err := secure.Open(rk, v.f.Recovery.DataKey, aadRecoveryDEK)
	if err != nil {
		return "", ErrBadRecovery
	}
	hsk, err := secure.Open(rk, v.f.Recovery.HighKey, aadRecoveryHSK)
	if err != nil {
		zero(dek)
		return "", ErrBadRecovery
	}
	defer zero(hsk)

	kdf := secure.DefaultKDF()
	kek, err := kdf.Derive(newPw)
	if err != nil {
		return "", err
	}
	defer zero(kek)
	check, err := secure.Seal(kek, []byte(checkPlain), aadCheck)
	if err != nil {
		return "", err
	}
	dataKey, err := secure.Seal(kek, dek, aadDataKey)
	if err != nil {
		return "", err
	}
	highKey, err := secure.Seal(kek, hsk, aadHighKey)
	if err != nil {
		return "", err
	}
	recCode, recBlock, err := newRecoveryBlock(dek, hsk)
	if err != nil {
		return "", err
	}
	v.f.KDF = kdf
	v.f.Check = check
	v.f.DataKey = dataKey
	v.f.HighKey = highKey
	v.f.Recovery = recBlock
	if err := v.saveLocked(); err != nil {
		return "", err
	}
	v.clearKeysLocked()
	v.dek = dek
	v.unlocked = true
	v.lastActive = time.Now()
	return recCode, nil
}

// Schema returns the full schema: built-in dictionary + custom categories and
// fields.
func (v *Vault) Schema() []dict.CategoryDef {
	v.mu.Lock()
	defer v.mu.Unlock()
	var custom []dict.CategoryDef
	if v.f != nil {
		custom = v.f.Custom
	}
	return v.dict.Merge(custom)
}

// ---- field operations -----------------------------------------------------

func maskPlaceholder() string {
	// random length 6..11 so the mask does not leak the value's length
	nBig, err := rand.Int(rand.Reader, big.NewInt(6))
	n := 8
	if err == nil {
		n = int(nBig.Int64()) + 6
	}
	return strings.Repeat("•", n)
}

func preview(v any, tier string, filled bool) string {
	if !filled {
		return ""
	}
	if dict.IsSensitive(tier) {
		return "••••••"
	}
	raw, err := json.Marshal(v)
	if err != nil {
		return ""
	}
	s := string(raw)
	r := []rune(s)
	if len(r) > 60 {
		return string(r[:60]) + "…"
	}
	return s
}

func isEmptyValue(v any) bool {
	if v == nil {
		return true
	}
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t) == ""
	case []any:
		return len(t) == 0
	case map[string]any:
		return len(t) == 0
	}
	return false
}

func (v *Vault) fieldViewLocked(def dict.FieldDef, rec FieldRecord, filled bool) FieldView {
	fv := FieldView{
		ID:          def.ID,
		Category:    def.Category,
		Label:       def.Label,
		Type:        def.Type,
		Sensitivity: def.Sensitivity,
		Filled:      filled,
		Custom:      def.Custom,
	}
	if filled {
		fv.UpdatedAt = rec.At
		if dict.IsSensitive(def.Sensitivity) && v.f.Settings.MaskSensitive {
			fv.Masked = maskPlaceholder()
		} else if dict.IsSensitive(def.Sensitivity) && !v.f.Settings.MaskSensitive {
			// masking disabled by the user: still only reveal sensitive values
			// through Reveal(); the list keeps them hidden.
			fv.Masked = maskPlaceholder()
		} else {
			var val any
			if plain, err := secure.Open(v.dek, rec.CT, aadFieldPrefix+def.ID); err == nil {
				_ = json.Unmarshal(plain, &val)
			}
			fv.Value = val
		}
	}
	return fv
}

// List returns every schema field with its state. Sensitive values are
// returned masked.
func (v *Vault) List() ([]FieldView, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return nil, err
	}
	schema := v.dict.Merge(v.f.Custom)
	out := make([]FieldView, 0, 160)
	for _, c := range schema {
		for _, def := range c.Fields {
			rec, ok := v.f.Fields[def.ID]
			out = append(out, v.fieldViewLocked(def, rec, ok))
		}
	}
	return out, nil
}

// FieldView returns one field's view.
func (v *Vault) FieldView(id string) (FieldView, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return FieldView{}, err
	}
	def, ok := dict.FieldFromMerged(v.dict.Merge(v.f.Custom), id)
	if !ok {
		return FieldView{}, ErrUnknownField
	}
	rec, filled := v.f.Fields[id]
	return v.fieldViewLocked(def, rec, filled), nil
}

// SetField writes a value. Passing nil, "", [] or {} clears the field.
// source is recorded in history ("user" or "ai").
func (v *Vault) SetField(id string, value any, source string) (FieldView, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return FieldView{}, err
	}
	if source == "" {
		source = "user"
	}
	def, ok := dict.FieldFromMerged(v.dict.Merge(v.f.Custom), id)
	if !ok {
		return FieldView{}, ErrUnknownField
	}
	clearing := isEmptyValue(value)
	if !clearing {
		// normalise through JSON so we store exactly what JSON can represent
		raw, err := json.Marshal(value)
		if err != nil {
			return FieldView{}, fmt.Errorf("%w: %v", ErrBadValue, err)
		}
		var norm any
		if err := json.Unmarshal(raw, &norm); err != nil {
			return FieldView{}, ErrBadValue
		}
		value = norm
	}

	oldRec, hadOld := v.f.Fields[id]
	var oldPreview string
	if hadOld {
		if dict.IsSensitive(def.Sensitivity) {
			oldPreview = "••••••"
		} else if plain, err := secure.Open(v.dek, oldRec.CT, aadFieldPrefix+id); err == nil {
			var oldVal any
			if json.Unmarshal(plain, &oldVal) == nil {
				oldPreview = preview(oldVal, def.Sensitivity, true)
			}
		}
	}

	now := nowISO()
	var newCT, newPreview string
	op := "set"
	if clearing {
		op = "clear"
		delete(v.f.Fields, id)
	} else {
		raw, _ := json.Marshal(value)
		tier := dict.NormalizeTier(def.Sensitivity)
		if tier == dict.HighlySensitive {
			if !v.highReadyLocked() {
				return FieldView{}, ErrReauthRequired
			}
			ct, err := secure.Seal(v.hsk, raw, aadFieldPrefix+id)
			if err != nil {
				return FieldView{}, err
			}
			newCT = ct
		} else {
			ct, err := secure.Seal(v.dek, raw, aadFieldPrefix+id)
			if err != nil {
				return FieldView{}, err
			}
			newCT = ct
		}
		v.f.Fields[id] = FieldRecord{CT: newCT, Tier: dict.NormalizeTier(def.Sensitivity), At: now}
		newPreview = preview(value, def.Sensitivity, true)
		if dict.IsSensitive(def.Sensitivity) {
			newPreview = "••••••"
		}
	}
	// history
	h := HistoryRecord{
		ID:         newID(),
		At:         now,
		Field:      id,
		Label:      def.Label,
		Op:         op,
		Source:     source,
		Sensitive:  dict.IsSensitive(def.Sensitivity),
		OldPreview: oldPreview,
		NewPreview: newPreview,
		NewCT:      newCT,
	}
	if hadOld {
		h.OldCT = oldRec.CT
	}
	v.f.History = append(v.f.History, h)
	if len(v.f.History) > maxHistoryItems {
		v.f.History = v.f.History[len(v.f.History)-maxHistoryItems:]
	}
	if err := v.saveLocked(); err != nil {
		return FieldView{}, err
	}
	rec, filled := v.f.Fields[id]
	return v.fieldViewLocked(def, rec, filled), nil
}

// Reveal decrypts and returns a field value. highly_sensitive fields require
// a recent Reauth (ErrReauthRequired otherwise).
func (v *Vault) Reveal(id string) (any, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return nil, err
	}
	def, ok := dict.FieldFromMerged(v.dict.Merge(v.f.Custom), id)
	if !ok {
		return nil, ErrUnknownField
	}
	rec, filled := v.f.Fields[id]
	if !filled {
		return nil, nil
	}
	var key []byte
	if dict.NormalizeTier(def.Sensitivity) == dict.HighlySensitive {
		if !v.highReadyLocked() {
			return nil, ErrReauthRequired
		}
		key = v.hsk
	} else {
		key = v.dek
	}
	plain, err := secure.Open(key, rec.CT, aadFieldPrefix+id)
	if err != nil {
		return nil, fmt.Errorf("decrypt %s: %w", id, err)
	}
	var val any
	if err := json.Unmarshal(plain, &val); err != nil {
		return nil, err
	}
	return val, nil
}

// AddCustomField adds a user-defined field to an existing (or custom)
// category.
func (v *Vault) AddCustomField(categoryID, label, typ, sensitivity string) (FieldView, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return FieldView{}, err
	}
	label = strings.TrimSpace(label)
	if label == "" {
		return FieldView{}, fmt.Errorf("%w: empty label", ErrBadValue)
	}
	if typ == "" {
		typ = "string"
	}
	tier := dict.NormalizeTier(sensitivity)
	if categoryID == "" {
		categoryID = "basic"
	}
	// find existing custom category entry or create a stub
	idx := -1
	for i, c := range v.f.Custom {
		if c.ID == categoryID {
			idx = i
			break
		}
	}
	if idx < 0 {
		v.f.Custom = append(v.f.Custom, dict.CategoryDef{ID: categoryID, Custom: true})
		idx = len(v.f.Custom) - 1
	}
	id := categoryID + ".custom_" + newID()[:8]
	def := dict.FieldDef{ID: id, Category: categoryID, Label: label, Type: typ, Sensitivity: tier, Custom: true}
	v.f.Custom[idx].Fields = append(v.f.Custom[idx].Fields, def)
	if err := v.saveLocked(); err != nil {
		return FieldView{}, err
	}
	return FieldView{ID: id, Category: categoryID, Label: label, Type: typ, Sensitivity: tier, Custom: true}, nil
}

// AddCustomCategory creates a new top-level module.
func (v *Vault) AddCustomCategory(name string) (dict.CategoryDef, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return dict.CategoryDef{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return dict.CategoryDef{}, ErrBadValue
	}
	c := dict.CategoryDef{ID: "custom_" + newID()[:6], Name: name, Icon: "folder", Custom: true}
	v.f.Custom = append(v.f.Custom, c)
	if err := v.saveLocked(); err != nil {
		return dict.CategoryDef{}, err
	}
	return c, nil
}

// History returns recent changes, newest first.
func (v *Vault) History() ([]HistoryView, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return nil, err
	}
	out := make([]HistoryView, 0, len(v.f.History))
	for i := len(v.f.History) - 1; i >= 0; i-- {
		h := v.f.History[i]
		out = append(out, HistoryView{
			ID: h.ID, At: h.At, Field: h.Field, Label: h.Label, Op: h.Op,
			Source: h.Source, Sensitive: h.Sensitive, Old: h.OldPreview, New: h.NewPreview,
		})
	}
	return out, nil
}

// RevertHistory restores the value a history entry replaced.
func (v *Vault) RevertHistory(entryID string) (FieldView, error) {
	v.mu.Lock()
	idx := -1
	for i := len(v.f.History) - 1; i >= 0; i-- {
		if v.f.History[i].ID == entryID {
			idx = i
			break
		}
	}
	if idx < 0 {
		v.mu.Unlock()
		return FieldView{}, ErrUnknownField
	}
	h := v.f.History[idx]
	v.mu.Unlock()
	// Clearing when there was no previous value; otherwise restoring the old
	// ciphertext verbatim means sensitive values never need to be decrypted.
	if h.OldCT == "" {
		return v.SetField(h.Field, nil, "revert")
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return FieldView{}, err
	}
	def, ok := dict.FieldFromMerged(v.dict.Merge(v.f.Custom), h.Field)
	if !ok {
		return FieldView{}, ErrUnknownField
	}
	tier := dict.NormalizeTier(def.Sensitivity)
	if tier == dict.HighlySensitive && !v.highReadyLocked() {
		// Restoring ciphertext doesn't need HSK, but be consistent: the value
		// becomes visible again through Reveal which requires reauth anyway.
	}
	v.f.Fields[h.Field] = FieldRecord{CT: h.OldCT, Tier: tier, At: nowISO()}
	v.f.History = append(v.f.History, HistoryRecord{
		ID: newID(), At: nowISO(), Field: h.Field, Label: def.Label, Op: "revert", Source: "revert",
		Sensitive: dict.IsSensitive(def.Sensitivity), OldPreview: h.NewPreview, NewPreview: h.OldPreview,
		OldCT: h.NewCT, NewCT: h.OldCT,
	})
	if len(v.f.History) > maxHistoryItems {
		v.f.History = v.f.History[len(v.f.History)-maxHistoryItems:]
	}
	if err := v.saveLocked(); err != nil {
		return FieldView{}, err
	}
	rec, filled := v.f.Fields[h.Field]
	return v.fieldViewLocked(def, rec, filled), nil
}

// PreviewValue returns a field's current value for diff display: sensitive
// values come back nil with filled=true.
func (v *Vault) PreviewValue(id string) (val any, filled bool, err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return nil, false, err
	}
	def, ok := dict.FieldFromMerged(v.dict.Merge(v.f.Custom), id)
	if !ok {
		return nil, false, ErrUnknownField
	}
	rec, ok := v.f.Fields[id]
	if !ok {
		return nil, false, nil
	}
	if dict.IsSensitive(def.Sensitivity) {
		return nil, true, nil
	}
	plain, err := secure.Open(v.dek, rec.CT, aadFieldPrefix+id)
	if err != nil {
		return nil, true, err
	}
	if err := json.Unmarshal(plain, &val); err != nil {
		return nil, true, err
	}
	return val, true, nil
}

// ---- AI config & chat -----------------------------------------------------

// AIConfigView returns the AI configuration without the API key.
func (v *Vault) AIConfigView() (AIConfigView, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return AIConfigView{}, err
	}
	out := AIConfigView{Provider: v.f.AI.Provider, BaseURL: v.f.AI.BaseURL, Model: v.f.AI.Model}
	out.HasKey = v.f.AI.KeyCT != ""
	return out, nil
}

// SetAIConfig updates the AI configuration. An empty apiKey keeps the stored
// key; clearKey removes it.
func (v *Vault) SetAIConfig(provider, baseURL, model, apiKey string, clearKey bool) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return err
	}
	if provider == "" {
		provider = "deepseek"
	}
	v.f.AI.Provider = provider
	v.f.AI.BaseURL = strings.TrimSpace(baseURL)
	v.f.AI.Model = strings.TrimSpace(model)
	if clearKey {
		v.f.AI.KeyCT = ""
	} else if strings.TrimSpace(apiKey) != "" {
		ct, err := secure.Seal(v.dek, []byte(strings.TrimSpace(apiKey)), aadAIKey)
		if err != nil {
			return err
		}
		v.f.AI.KeyCT = ct
	}
	return v.saveLocked()
}

// AIKey returns the decrypted AI config including the key (internal use).
func (v *Vault) AIKey() (provider, baseURL, model, apiKey string, err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return "", "", "", "", err
	}
	if v.f.AI.KeyCT == "" {
		return v.f.AI.Provider, v.f.AI.BaseURL, v.f.AI.Model, "", nil
	}
	plain, err := secure.Open(v.dek, v.f.AI.KeyCT, aadAIKey)
	if err != nil {
		return "", "", "", "", err
	}
	return v.f.AI.Provider, v.f.AI.BaseURL, v.f.AI.Model, string(plain), nil
}

// Chat returns the stored conversation.
func (v *Vault) Chat() ([]ChatMessage, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return nil, err
	}
	if v.f.ChatCT == "" {
		return []ChatMessage{}, nil
	}
	plain, err := secure.Open(v.dek, v.f.ChatCT, aadChat)
	if err != nil {
		return []ChatMessage{}, nil
	}
	var msgs []ChatMessage
	if err := json.Unmarshal(plain, &msgs); err != nil {
		return []ChatMessage{}, nil
	}
	return msgs, nil
}

// SetChat persists the conversation (sealed with the data key).
func (v *Vault) SetChat(msgs []ChatMessage) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return err
	}
	if len(msgs) == 0 {
		v.f.ChatCT = ""
		return v.saveLocked()
	}
	raw, err := json.Marshal(msgs)
	if err != nil {
		return err
	}
	ct, err := secure.Seal(v.dek, raw, aadChat)
	if err != nil {
		return err
	}
	v.f.ChatCT = ct
	return v.saveLocked()
}

// ---- backup / export ------------------------------------------------------

type backupEnvelope struct {
	Magic     string           `json:"magic"`
	Version   int              `json:"version"`
	CreatedAt string           `json:"createdAt"`
	KDF       secure.KDFParams `json:"kdf"`
	CT        string           `json:"ct"`
}

// ExportBackup returns an encrypted backup of the whole vault file, protected
// by the given backup password.
func (v *Vault) ExportBackup(password string) (BackupBlob, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return BackupBlob{}, err
	}
	if len([]rune(password)) < minBackupPass {
		return BackupBlob{}, ErrTooShort
	}
	payload, err := json.Marshal(v.f)
	if err != nil {
		return BackupBlob{}, err
	}
	kdf := secure.DefaultKDF()
	key, err := kdf.Derive(password)
	if err != nil {
		return BackupBlob{}, err
	}
	defer zero(key)
	ct, err := secure.Seal(key, payload, aadBackup)
	if err != nil {
		return BackupBlob{}, err
	}
	env := backupEnvelope{Magic: backupMagic, Version: backupVersion, CreatedAt: nowISO(), KDF: kdf, CT: ct}
	raw, err := json.MarshalIndent(env, "", "  ")
	if err != nil {
		return BackupBlob{}, err
	}
	name := "hippocampus-backup-" + time.Now().Format("20060102-150405") + ".hbackup"
	return BackupBlob{Filename: name, DataB64: secure.B64(raw), Size: len(raw)}, nil
}

// ImportBackup replaces the vault with the contents of a backup file. The
// vault returns to the locked state; unlock it with the backup's master
// password.
func (v *Vault) ImportBackup(dataB64, password string) error {
	raw, err := secure.B64Dec(strings.TrimSpace(dataB64))
	if err != nil {
		return ErrBadBackup
	}
	var env backupEnvelope
	if err := json.Unmarshal(raw, &env); err != nil || env.Magic != backupMagic {
		return ErrBadBackup
	}
	key, err := env.KDF.Derive(password)
	if err != nil {
		return ErrBadBackup
	}
	defer zero(key)
	plain, err := secure.Open(key, env.CT, aadBackup)
	if err != nil {
		return ErrWrongPassword
	}
	var f File
	if err := json.Unmarshal(plain, &f); err != nil || f.Check == "" || f.DataKey == "" || f.HighKey == "" {
		return ErrBadBackup
	}
	if f.Fields == nil {
		f.Fields = map[string]FieldRecord{}
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	v.lockLocked()
	v.f = &f
	v.exists = true
	if err := v.saveLocked(); err != nil {
		return err
	}
	v.clearKeysLocked()
	v.unlocked = false
	return nil
}

// ExportPlain returns all filled fields decrypted as JSON. Requires the high
// key, so a recent Reauth is needed when highly_sensitive fields exist.
func (v *Vault) ExportPlain(password string) (BackupBlob, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return BackupBlob{}, err
	}
	kek, err := v.f.KDF.Derive(password)
	if err != nil {
		return BackupBlob{}, err
	}
	plain, err := secure.Open(kek, v.f.Check, aadCheck)
	zero(kek)
	if err != nil || string(plain) != checkPlain {
		return BackupBlob{}, ErrWrongPassword
	}
	schema := v.dict.Merge(v.f.Custom)
	out := map[string]any{}
	for _, c := range schema {
		for _, def := range c.Fields {
			rec, ok := v.f.Fields[def.ID]
			if !ok {
				continue
			}
			key := v.dek
			if dict.NormalizeTier(def.Sensitivity) == dict.HighlySensitive {
				if !v.highReadyLocked() {
					return BackupBlob{}, ErrReauthRequired
				}
				key = v.hsk
			}
			p, err := secure.Open(key, rec.CT, aadFieldPrefix+def.ID)
			if err != nil {
				continue
			}
			var val any
			if json.Unmarshal(p, &val) == nil {
				out[def.ID] = val
			}
		}
	}
	doc := map[string]any{
		"schema":     "hippocampus-plain-export",
		"version":    1,
		"exportedAt": nowISO(),
		"fields":     out,
	}
	raw, _ := json.MarshalIndent(doc, "", "  ")
	name := "hippocampus-plain-" + time.Now().Format("20060102-150405") + ".json"
	return BackupBlob{Filename: name, DataB64: secure.B64(raw), Size: len(raw)}, nil
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	const alpha = "0123456789abcdefghijklmnopqrstuvwxyz"
	for i := range b {
		b[i] = alpha[int(b[i])%len(alpha)]
	}
	return string(b)
}

// ---- attachments ----------------------------------------------------------
//
// Attachment bytes are sealed with the data key and stored in
// <dataDir>/attachments/<id>.bin. The attachment directory is a sibling of the
// vault file.

const maxAttachmentName = 200

func (v *Vault) attachmentsDir() string {
	return filepath.Join(filepath.Dir(v.path), "attachments")
}

func sanitizeFileName(name string) string {
	name = filepath.Base(strings.TrimSpace(name))
	name = strings.Map(func(r rune) rune {
		if r == 47 || r == 92 || r == 58 || r == 42 || r == 63 || r == 34 || r == 60 || r == 62 || r == 124 || r < 32 {
			return 95
		}
		return r
	}, name)
	if name == "" || name == "." || name == ".." {
		name = "file"
	}
	if len([]rune(name)) > maxAttachmentName {
		name = string([]rune(name)[:maxAttachmentName])
	}
	return name
}

// SaveAttachment encrypts raw bytes and returns the new attachment id.
func (v *Vault) SaveAttachment(name string, raw []byte) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return "", err
	}
	id := newID() + newID()
	ct, err := secure.Seal(v.dek, raw, "hippocampus.att:"+id)
	if err != nil {
		return "", err
	}
	dir := v.attachmentsDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	meta := map[string]string{"id": id, "name": sanitizeFileName(name), "at": nowISO()}
	metaRaw, _ := json.Marshal(meta)
	if err := os.WriteFile(filepath.Join(dir, id+".meta"), metaRaw, 0o600); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, id+".bin"), []byte(ct), 0o600); err != nil {
		return "", err
	}
	return id, nil
}

// ReadAttachment decrypts a stored attachment.
func (v *Vault) ReadAttachment(id string) (string, []byte, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return "", nil, err
	}
	if id == "" || (strings.ContainsRune(id, '/') || strings.ContainsRune(id, '.')) {
		return "", nil, ErrBadValue
	}
	dir := v.attachmentsDir()
	metaRaw, err := os.ReadFile(filepath.Join(dir, id+".meta"))
	if err != nil {
		return "", nil, os.ErrNotExist
	}
	var meta struct {
		Name string `json:"name"`
	}
	_ = json.Unmarshal(metaRaw, &meta)
	ctRaw, err := os.ReadFile(filepath.Join(dir, id+".bin"))
	if err != nil {
		return "", nil, os.ErrNotExist
	}
	raw, err := secure.Open(v.dek, string(ctRaw), "hippocampus.att:"+id)
	if err != nil {
		return "", nil, err
	}
	if meta.Name == "" {
		meta.Name = id
	}
	return meta.Name, raw, nil
}

// DeleteAttachment removes an attachment from disk.
func (v *Vault) DeleteAttachment(id string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.guardLocked(); err != nil {
		return err
	}
	if id == "" || (strings.ContainsRune(id, '/') || strings.ContainsRune(id, '.')) {
		return ErrBadValue
	}
	dir := v.attachmentsDir()
	_ = os.Remove(filepath.Join(dir, id+".bin"))
	_ = os.Remove(filepath.Join(dir, id+".meta"))
	return nil
}
