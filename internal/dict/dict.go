// Package dict holds the personal-data field dictionary: 13 built-in
// categories (from personal-data-dictionary.json) plus a few Hippocampus
// extensions (password vault, expiry reminders, attachments).
package dict

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

//go:embed personal-data-dictionary.json
var rawDict []byte

// FieldDef describes a single field in the dictionary.
type FieldDef struct {
	ID          string `json:"id"`
	Category    string `json:"category"`
	Label       string `json:"label"`
	Type        string `json:"type"`
	Sensitivity string `json:"sensitivity"`
	Example     any    `json:"example,omitempty"`
	Custom      bool   `json:"custom,omitempty"`
}

// CategoryDef groups fields under a module.
type CategoryDef struct {
	ID     string     `json:"id"`
	Name   string     `json:"name"`
	Icon   string     `json:"icon,omitempty"`
	Fields []FieldDef `json:"fields"`
	Custom bool       `json:"custom,omitempty"`
}

// Dict is the parsed, ordered data dictionary.
type Dict struct {
	Categories []CategoryDef
	byID       map[string]FieldDef
}

// Sensitivity tiers, ordered from least to most private.
const (
	Public          = "public"
	Internal        = "internal"
	Sensitive       = "sensitive"
	HighlySensitive = "highly_sensitive"
)

// IsSensitive reports whether a value of this tier must be masked by default
// and never leaves the device unless the user reveals it.
func IsSensitive(tier string) bool {
	return tier == Sensitive || tier == HighlySensitive
}

// Load parses the embedded dictionary.
func Load() (*Dict, error) {
	d := &Dict{byID: map[string]FieldDef{}}
	if err := parseCategories(rawDict, d); err != nil {
		return nil, err
	}
	// Hippocampus extensions: modules the original dictionary did not have.
	d.appendExtra(CategoryDef{
		ID: "credentials", Name: "密码保险箱", Icon: "key",
		Fields: []FieldDef{
			{Label: "账号凭证", Type: "array", Sensitivity: HighlySensitive, Example: []any{}},
		},
	})
	d.appendExtra(CategoryDef{
		ID: "reminders", Name: "到期提醒", Icon: "bell",
		Fields: []FieldDef{
			{Label: "到期事项", Type: "array", Sensitivity: Internal, Example: []any{}},
		},
	})
	d.appendExtra(CategoryDef{
		ID: "documents", Name: "证件附件", Icon: "paperclip",
		Fields: []FieldDef{
			{Label: "附件文件", Type: "array", Sensitivity: Sensitive, Example: []any{}},
		},
	})
	return d, nil
}

func (d *Dict) appendExtra(c CategoryDef) {
	for i := range c.Fields {
		c.Fields[i].ID = c.ID + "." + slug(c.Fields[i].Label, i)
		c.Fields[i].Category = c.ID
		d.byID[c.Fields[i].ID] = c.Fields[i]
	}
	d.Categories = append(d.Categories, c)
}

func slug(label string, i int) string {
	switch label {
	case "账号凭证":
		return "items"
	case "到期事项":
		return "items"
	case "附件文件":
		return "files"
	}
	return fmt.Sprintf("f%d", i)
}

// Field looks up a field definition.
func (d *Dict) Field(id string) (FieldDef, bool) {
	f, ok := d.byID[id]
	return f, ok
}

// AllFields returns every built-in field in display order.
func (d *Dict) AllFields() []FieldDef {
	var out []FieldDef
	for _, c := range d.Categories {
		out = append(out, c.Fields...)
	}
	return out
}

// Merge returns the built-in categories with custom categories/fields merged
// in. A custom category whose ID matches a built-in one appends its fields to
// that category instead of creating a duplicate.
func (d *Dict) Merge(custom []CategoryDef) []CategoryDef {
	out := make([]CategoryDef, 0, len(d.Categories)+len(custom))
	for _, c := range d.Categories {
		c.Fields = slices.Clone(c.Fields)
		out = append(out, c)
	}
	index := map[string]int{}
	for i, c := range out {
		index[c.ID] = i
	}
	for _, cc := range custom {
		cc.Custom = true
		if i, ok := index[cc.ID]; ok {
			for _, f := range cc.Fields {
				f.Custom = true
				if f.Category == "" {
					f.Category = cc.ID
				}
				if !slices.ContainsFunc(out[i].Fields, func(x FieldDef) bool { return x.ID == f.ID }) {
					out[i].Fields = append(out[i].Fields, f)
				}
			}
			continue
		}
		index[cc.ID] = len(out)
		for j := range cc.Fields {
			cc.Fields[j].Custom = true
			if cc.Fields[j].Category == "" {
				cc.Fields[j].Category = cc.ID
			}
		}
		out = append(out, cc)
	}
	return out
}

// FieldFromMerged finds a field definition in a merged schema.
func FieldFromMerged(schema []CategoryDef, id string) (FieldDef, bool) {
	for _, c := range schema {
		for _, f := range c.Fields {
			if f.ID == id {
				return f, true
			}
		}
	}
	return FieldDef{}, false
}

// ---- ordered JSON parsing -------------------------------------------------

func parseCategories(raw []byte, d *Dict) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	if delim, ok := tok.(json.Delim); !ok || delim != '{' {
		return fmt.Errorf("dictionary: expected top-level object")
	}
	for dec.More() {
		key, err := dec.Token()
		if err != nil {
			return err
		}
		if key == "categories" {
			if err := parseCategoryMap(dec, d); err != nil {
				return err
			}
			continue
		}
		if err := skipValue(dec); err != nil {
			return err
		}
	}
	if _, err := dec.Token(); err != nil {
		return err
	}
	for i := range d.Categories {
		d.Categories[i].Icon = defaultIcon(d.Categories[i].ID)
	}
	return nil
}

func parseCategoryMap(dec *json.Decoder, d *Dict) error {
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	if delim, ok := tok.(json.Delim); !ok || delim != '{' {
		return fmt.Errorf("dictionary: categories is not an object")
	}
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return err
		}
		catID, _ := keyTok.(string)
		cat := CategoryDef{ID: catID}
		tok, err := dec.Token()
		if err != nil {
			return err
		}
		if delim, ok := tok.(json.Delim); !ok || delim != '{' {
			return fmt.Errorf("dictionary: category %s is not an object", catID)
		}
		for dec.More() {
			fieldKeyTok, err := dec.Token()
			if err != nil {
				return err
			}
			switch fieldKeyTok {
			case "name":
				var name string
				if err := dec.Decode(&name); err != nil {
					return err
				}
				cat.Name = name
			case "fields":
				fields, err := parseFieldMap(dec, catID)
				if err != nil {
					return err
				}
				cat.Fields = fields
			default:
				if err := skipValue(dec); err != nil {
					return err
				}
			}
		}
		if _, err := dec.Token(); err != nil { // closing }
			return err
		}
		for i := range cat.Fields {
			cat.Fields[i].ID = catID + "." + cat.Fields[i].ID
			cat.Fields[i].Category = catID
			d.byID[cat.Fields[i].ID] = cat.Fields[i]
		}
		d.Categories = append(d.Categories, cat)
	}
	_, err = dec.Token() // closing }
	return err
}

func parseFieldMap(dec *json.Decoder, catID string) ([]FieldDef, error) {
	tok, err := dec.Token()
	if err != nil {
		return nil, err
	}
	if delim, ok := tok.(json.Delim); !ok || delim != '{' {
		return nil, fmt.Errorf("dictionary: fields of %s is not an object", catID)
	}
	var fields []FieldDef
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, err
		}
		name, _ := keyTok.(string)
		var meta struct {
			Label       string `json:"label"`
			Type        string `json:"type"`
			Sensitivity string `json:"sensitivity"`
			Example     any    `json:"example"`
		}
		if err := dec.Decode(&meta); err != nil {
			return nil, err
		}
		if meta.Sensitivity == "" {
			meta.Sensitivity = Internal
		}
		fields = append(fields, FieldDef{
			ID:          name, // prefixed by caller
			Category:    catID,
			Label:       meta.Label,
			Type:        meta.Type,
			Sensitivity: meta.Sensitivity,
			Example:     meta.Example,
		})
	}
	if _, err := dec.Token(); err != nil { // closing }
		return nil, err
	}
	return fields, nil
}

// skipValue consumes the next JSON value from the decoder.
func skipValue(dec *json.Decoder) error {
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	if delim, ok := tok.(json.Delim); ok && (delim == '{' || delim == '[') {
		depth := 1
		for depth > 0 {
			t, err := dec.Token()
			if err != nil {
				return err
			}
			if d, ok := t.(json.Delim); ok {
				if d == '{' || d == '[' {
					depth++
				} else {
					depth--
				}
			}
		}
	}
	return nil
}

func defaultIcon(id string) string {
	switch id {
	case "basic":
		return "user"
	case "health":
		return "heart"
	case "contact_social":
		return "users"
	case "education_career":
		return "graduation"
	case "housing":
		return "home"
	case "assets":
		return "wallet"
	case "liabilities_expenses":
		return "receipt"
	case "income_cashflow":
		return "trending"
	case "legal_insurance":
		return "shield"
	case "digital_assets":
		return "monitor"
	case "habits_interests":
		return "sparkles"
	case "security_privacy":
		return "lock"
	}
	return "folder"
}

// NormalizeTier maps an arbitrary string to a known tier.
func NormalizeTier(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case Public:
		return Public
	case Sensitive:
		return Sensitive
	case HighlySensitive, "highly-senstive", "highly":
		return HighlySensitive
	default:
		return Internal
	}
}
