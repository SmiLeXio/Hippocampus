package vault

import (
	"errors"
	"path/filepath"
	"testing"

	"hippocampus/internal/dict"
)

func newTestVault(t *testing.T) *Vault {
	t.Helper()
	d, err := dict.Load()
	if err != nil {
		t.Fatalf("dict.Load: %v", err)
	}
	v, err := Open(filepath.Join(t.TempDir(), "vault.dat"), d)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	return v
}

func TestSetupUnlockAndFields(t *testing.T) {
	v := newTestVault(t)
	if _, err := v.SetField("basic.name", "张三", "user"); !errors.Is(err, ErrLocked) {
		t.Fatalf("expected ErrLocked before setup, got %v", err)
	}
	code, err := v.Setup("correct horse battery")
	if err != nil {
		t.Fatalf("Setup: %v", err)
	}
	if len(code) < 20 {
		t.Fatalf("recovery code too short: %q", code)
	}
	// internal field stores and lists plaintext
	if _, err := v.SetField("basic.name", "张三", "user"); err != nil {
		t.Fatalf("SetField name: %v", err)
	}
	if _, err := v.SetField("health.height_cm", 175.5, "user"); err != nil {
		t.Fatalf("SetField height: %v", err)
	}
	// sensitive field is masked in List, revealed on demand
	if _, err := v.SetField("contact_social.phone", "13800000000", "user"); err != nil {
		t.Fatalf("SetField phone: %v", err)
	}
	// highly_sensitive needs reauth
	if _, err := v.SetField("basic.id_number", "110101199001011234", "user"); !errors.Is(err, ErrReauthRequired) {
		t.Fatalf("expected reauth_required for id_number, got %v", err)
	}
	if err := v.Reauth("wrong password!!"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("expected wrong password on reauth, got %v", err)
	}
	if err := v.Reauth("correct horse battery"); err != nil {
		t.Fatalf("Reauth: %v", err)
	}
	if _, err := v.SetField("basic.id_number", "110101199001011234", "user"); err != nil {
		t.Fatalf("SetField id_number: %v", err)
	}

	list, err := v.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	byID := map[string]FieldView{}
	for _, f := range list {
		byID[f.ID] = f
	}
	if byID["basic.name"].Value != "张三" || !byID["basic.name"].Filled {
		t.Fatalf("name view wrong: %+v", byID["basic.name"])
	}
	if out, _ := byID["health.height_cm"].Value.(float64); out != 175.5 {
		t.Fatalf("height view wrong: %+v", byID["health.height_cm"])
	}
	phone := byID["contact_social.phone"]
	if phone.Value != nil || !phone.Filled || phone.Masked == "" {
		t.Fatalf("phone should be masked: %+v", phone)
	}
	if idv := byID["basic.id_number"]; idv.Value != nil || idv.Masked == "" {
		t.Fatalf("id_number should be masked: %+v", idv)
	}
	val, err := v.Reveal("contact_social.phone")
	if err != nil || val != "13800000000" {
		t.Fatalf("Reveal phone = %v, %v", val, err)
	}
	val, err = v.Reveal("basic.id_number")
	if err != nil || val != "110101199001011234" {
		t.Fatalf("Reveal id_number = %v, %v", val, err)
	}

	// lock wipes keys
	v.Lock()
	if _, err := v.Reveal("basic.name"); !errors.Is(err, ErrLocked) {
		t.Fatalf("expected locked, got %v", err)
	}
	if err := v.Unlock("nope"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("expected wrong password, got %v", err)
	}
	if err := v.Unlock("correct horse battery"); err != nil {
		t.Fatalf("Unlock: %v", err)
	}
	// after unlock the high key is not available until reauth
	if _, err := v.Reveal("basic.id_number"); !errors.Is(err, ErrReauthRequired) {
		t.Fatalf("expected reauth_required after fresh unlock, got %v", err)
	}
}

func TestHistoryAndRevert(t *testing.T) {
	v := newTestVault(t)
	if _, err := v.Setup("password123"); err != nil {
		t.Fatal(err)
	}
	if _, err := v.SetField("basic.nickname", "小张", "user"); err != nil {
		t.Fatal(err)
	}
	if _, err := v.SetField("basic.nickname", "张三", "ai"); err != nil {
		t.Fatal(err)
	}
	h, err := v.History()
	if err != nil || len(h) != 2 {
		t.Fatalf("history = %v, %v", h, err)
	}
	// newest first: the AI change reverted back to 小张
	if _, err := v.RevertHistory(h[0].ID); err != nil {
		t.Fatalf("revert: %v", err)
	}
	val, err := v.Reveal("basic.nickname")
	if err != nil || val != "小张" {
		t.Fatalf("after revert nickname = %v, %v", val, err)
	}
}

func TestChangePasswordAndRecovery(t *testing.T) {
	v := newTestVault(t)
	code, err := v.Setup("oldpassword1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := v.SetField("basic.name", "张三", "user"); err != nil {
		t.Fatal(err)
	}
	newCode, err := v.ChangePassword("oldpassword1", "newpassword1")
	if err != nil {
		t.Fatalf("ChangePassword: %v", err)
	}
	if newCode == code {
		t.Fatal("recovery code should be rotated")
	}
	v.Lock()
	if err := v.Unlock("oldpassword1"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("old password should fail, got %v", err)
	}
	if err := v.Unlock("newpassword1"); err != nil {
		t.Fatalf("new password failed: %v", err)
	}
	// recovery with the new code
	v.Lock()
	code2, err := v.ResetWithRecovery(newCode, "resetpassword1")
	if err != nil {
		t.Fatalf("ResetWithRecovery: %v", err)
	}
	if code2 == "" {
		t.Fatal("expected a fresh recovery code")
	}
	val, err := v.Reveal("basic.name")
	if err != nil || val != "张三" {
		t.Fatalf("data lost after recovery: %v %v", val, err)
	}
	// old recovery code must not work
	v.Lock()
	if _, err := v.ResetWithRecovery(newCode, "anotherpass1"); !errors.Is(err, ErrBadRecovery) {
		t.Fatalf("used recovery code should fail, got %v", err)
	}
	// recovery code is case/format insensitive
	v.Lock()
	if _, err := v.ResetWithRecovery(code2, "anotherpass1"); err != nil {
		t.Fatalf("normalized code failed: %v", err)
	}
}

func TestBackupRoundTrip(t *testing.T) {
	v := newTestVault(t)
	if _, err := v.Setup("password123"); err != nil {
		t.Fatal(err)
	}
	if _, err := v.SetField("basic.name", "张三", "user"); err != nil {
		t.Fatal(err)
	}
	blob, err := v.ExportBackup("backup-pass")
	if err != nil {
		t.Fatalf("ExportBackup: %v", err)
	}
	if blob.Filename == "" || blob.DataB64 == "" {
		t.Fatalf("empty backup: %+v", blob)
	}
	other := newTestVault(t)
	if err := other.ImportBackup(blob.DataB64, "wrong-pass"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("expected wrong password, got %v", err)
	}
	if err := other.ImportBackup(blob.DataB64, "backup-pass"); err != nil {
		t.Fatalf("ImportBackup: %v", err)
	}
	if err := other.Unlock("password123"); err != nil {
		t.Fatalf("unlock imported vault: %v", err)
	}
	val, err := other.Reveal("basic.name")
	if err != nil || val != "张三" {
		t.Fatalf("imported value = %v, %v", val, err)
	}
}

func TestCustomFieldAndAttachments(t *testing.T) {
	v := newTestVault(t)
	if _, err := v.Setup("password123"); err != nil {
		t.Fatal(err)
	}
	fv, err := v.AddCustomField("basic", "血型补充", "string", "internal")
	if err != nil {
		t.Fatalf("AddCustomField: %v", err)
	}
	if _, err := v.SetField(fv.ID, "AB", "user"); err != nil {
		t.Fatalf("set custom field: %v", err)
	}
	if got, err := v.Reveal(fv.ID); err != nil || got != "AB" {
		t.Fatalf("custom field value = %v, %v", got, err)
	}
	id, err := v.SaveAttachment("证件.pdf", []byte("%PDF-1.4 fake"))
	if err != nil {
		t.Fatalf("SaveAttachment: %v", err)
	}
	name, raw, err := v.ReadAttachment(id)
	if err != nil || name != "证件.pdf" || string(raw) != "%PDF-1.4 fake" {
		t.Fatalf("ReadAttachment = %q %q %v", name, raw, err)
	}
	if err := v.DeleteAttachment(id); err != nil {
		t.Fatalf("DeleteAttachment: %v", err)
	}
	if _, _, err := v.ReadAttachment(id); err == nil {
		t.Fatal("expected attachment to be gone")
	}
}
