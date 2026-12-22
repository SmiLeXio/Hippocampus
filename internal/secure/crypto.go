// Package secure holds the cryptographic primitives of the vault: key
// derivation from the master password, authenticated encryption of field
// values, and recovery codes.
package secure

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base32"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"golang.org/x/crypto/argon2"
)

// KDFParams describes how a password is stretched into a key.
type KDFParams struct {
	Algo    string `json:"algo"`
	Salt    string `json:"salt"` // base64
	Time    uint32 `json:"time"`
	Memory  uint32 `json:"memory"` // KiB
	Threads uint8  `json:"threads"`
}

// DefaultKDF returns fresh argon2id parameters (64 MiB, 3 passes).
func DefaultKDF() KDFParams {
	return KDFParams{
		Algo:    "argon2id",
		Salt:    B64(randBytes(16)),
		Time:    3,
		Memory:  64 * 1024,
		Threads: 4,
	}
}

// Derive stretches a secret into a 32-byte key.
func (p KDFParams) Derive(secret string) ([]byte, error) {
	salt, err := B64Dec(p.Salt)
	if err != nil {
		return nil, fmt.Errorf("bad salt: %w", err)
	}
	time := p.Time
	if time == 0 {
		time = 3
	}
	mem := p.Memory
	if mem == 0 {
		mem = 64 * 1024
	}
	threads := p.Threads
	if threads == 0 {
		threads = 4
	}
	return argon2.IDKey([]byte(secret), salt, time, mem, threads, 32), nil
}

// Seal encrypts plaintext with AES-256-GCM and returns base64(nonce|ciphertext).
// aad binds the ciphertext to its context (e.g. the field id).
func Seal(key, plaintext []byte, aad string) (string, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	out := gcm.Seal(nonce, nonce, plaintext, []byte(aad))
	return base64.StdEncoding.EncodeToString(out), nil
}

// Open decrypts a value produced by Seal.
func Open(key []byte, sealed string, aad string) ([]byte, error) {
	raw, err := base64.StdEncoding.DecodeString(sealed)
	if err != nil {
		return nil, errors.New("corrupted ciphertext")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(raw) < gcm.NonceSize()+gcm.Overhead() {
		return nil, errors.New("corrupted ciphertext")
	}
	nonce, ct := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	return gcm.Open(nil, nonce, ct, []byte(aad))
}

// RandomKey returns 32 random bytes.
func RandomKey() []byte { return randBytes(32) }

func randBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("crypto/rand failed: " + err.Error())
	}
	return b
}

// B64 encodes bytes as standard base64.
func B64(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

// B64Dec decodes standard base64.
func B64Dec(s string) ([]byte, error) { return base64.StdEncoding.DecodeString(s) }

// NewRecoveryCode returns a high-entropy recovery code: 8 groups of 4
// characters from an unambiguous alphabet (120 bits).
func NewRecoveryCode() string {
	// Crockford-style base32: no padding, no ambiguous characters.
	enc := base32.NewEncoding("ABCDEFGHJKLMNPQRSTUVWXYZ23456789").WithPadding(base32.NoPadding)
	raw := enc.EncodeToString(randBytes(15)) // 15 bytes -> 24 chars, 120 bits
	groups := make([]string, 0, 6)
	for i := 0; i+4 <= len(raw); i += 4 {
		groups = append(groups, raw[i:i+4])
	}
	return strings.Join(groups, "-")
}

// NormalizeRecovery canonicalizes a recovery code typed by the user.
func NormalizeRecovery(s string) string {
	s = strings.ToUpper(s)
	var b strings.Builder
	for _, r := range s {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	clean := b.String()
	var groups []string
	for i := 0; i+4 <= len(clean); i += 4 {
		groups = append(groups, clean[i:i+4])
	}
	if len(clean)%4 != 0 {
		groups = append(groups, clean[len(clean)-(len(clean)%4):])
	}
	return strings.Join(groups, "-")
}

// Equal compares two secrets in constant time.
func Equal(a, b []byte) bool { return subtle.ConstantTimeCompare(a, b) == 1 }
