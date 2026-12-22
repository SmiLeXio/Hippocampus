// Package ai talks to the supported LLM providers (DeepSeek, OpenAI Chat /
// Responses, Anthropic, Gemini and any OpenAI-compatible endpoint). It only
// knows about requests and replies; redaction lives in the service layer.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Config is a resolved provider configuration.
type Config struct {
	Provider string
	BaseURL  string
	Model    string
	APIKey   string
}

// Message is one chat turn.
type Message struct {
	Role    string `json:"role"` // user | assistant
	Content string `json:"content"`
}

// ProviderInfo describes a selectable provider for the settings UI.
type ProviderInfo struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	DefaultBase  string `json:"defaultBase"`
	DefaultModel string `json:"defaultModel"`
	Hint         string `json:"hint"`
}

// Providers lists the supported providers.
func Providers() []ProviderInfo {
	return []ProviderInfo{
		{ID: "deepseek", Name: "DeepSeek", DefaultBase: "https://api.deepseek.com", DefaultModel: "deepseek-chat", Hint: "OpenAI 兼容的 Chat Completions 接口"},
		{ID: "openai", Name: "OpenAI (Chat Completions)", DefaultBase: "https://api.openai.com/v1", DefaultModel: "gpt-4o-mini", Hint: "OpenAI 标准 Chat Completions"},
		{ID: "openai-responses", Name: "OpenAI (Responses API)", DefaultBase: "https://api.openai.com/v1", DefaultModel: "gpt-4o-mini", Hint: "OpenAI 新版 Responses 接口"},
		{ID: "anthropic", Name: "Anthropic (Claude)", DefaultBase: "https://api.anthropic.com", DefaultModel: "claude-sonnet-4-5", Hint: "Messages API，x-api-key 认证"},
		{ID: "gemini", Name: "Google Gemini", DefaultBase: "https://generativelanguage.googleapis.com", DefaultModel: "gemini-2.5-flash", Hint: "generateContent 接口"},
		{ID: "openai-compatible", Name: "OpenAI 兼容（自定义）", DefaultBase: "", DefaultModel: "", Hint: "任何兼容 /chat/completions 的服务，需自带 Base URL"},
	}
}

// ProviderDefault returns defaults for a provider id.
func ProviderDefault(provider string) ProviderInfo {
	for _, p := range Providers() {
		if p.ID == provider {
			return p
		}
	}
	return Providers()[0]
}

var httpClient = &http.Client{Timeout: 120 * time.Second}

// Chat sends the system prompt and conversation to the configured provider
// and returns the assistant's text reply.
func Chat(ctx context.Context, cfg Config, system string, msgs []Message) (string, error) {
	if cfg.Provider == "" {
		cfg.Provider = "deepseek"
	}
	if strings.TrimSpace(cfg.APIKey) == "" {
		return "", errors.New("ai_not_configured")
	}
	if cfg.BaseURL == "" {
		cfg.BaseURL = ProviderDefault(cfg.Provider).DefaultBase
	}
	cfg.BaseURL = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if cfg.Model == "" {
		cfg.Model = ProviderDefault(cfg.Provider).DefaultModel
	}
	if cfg.BaseURL == "" {
		return "", errors.New("ai_base_url_required")
	}
	if cfg.Model == "" {
		return "", errors.New("ai_model_required")
	}

	switch cfg.Provider {
	case "anthropic":
		return chatAnthropic(ctx, cfg, system, msgs)
	case "gemini":
		return chatGemini(ctx, cfg, system, msgs)
	case "openai-responses":
		return chatOpenAIResponses(ctx, cfg, system, msgs)
	default: // deepseek, openai, openai-compatible
		return chatOpenAIChat(ctx, cfg, system, msgs)
	}
}

func doJSON(ctx context.Context, method, url string, headers map[string]string, body any) ([]byte, int, error) {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, 0, err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, rdr)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, 0, errorf("请求失败：%v", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, resp.StatusCode, err
	}
	return raw, resp.StatusCode, nil
}

func errorf(format string, args ...any) error { return fmt.Errorf(format, args...) }

func httpError(status int, raw []byte) error {
	var eb struct {
		Error struct {
			Message string `json:"message"`
			Type    string `json:"type"`
		} `json:"error"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(raw, &eb)
	msg := eb.Error.Message
	if msg == "" {
		msg = eb.Message
	}
	if msg == "" {
		msg = string(raw)
	}
	if len(msg) > 300 {
		msg = msg[:300]
	}
	return fmt.Errorf("AI 接口返回 %d：%s", status, msg)
}

func toOpenAIMessages(system string, msgs []Message) []map[string]string {
	out := make([]map[string]string, 0, len(msgs)+1)
	if system != "" {
		out = append(out, map[string]string{"role": "system", "content": system})
	}
	for _, m := range msgs {
		role := m.Role
		if role != "assistant" {
			role = "user"
		}
		out = append(out, map[string]string{"role": role, "content": m.Content})
	}
	return out
}

// chatOpenAIChat handles DeepSeek, OpenAI Chat Completions and
// OpenAI-compatible endpoints.
func chatOpenAIChat(ctx context.Context, cfg Config, system string, msgs []Message) (string, error) {
	url := cfg.BaseURL + "/chat/completions"
	body := map[string]any{
		"model":       cfg.Model,
		"messages":    toOpenAIMessages(system, msgs),
		"temperature": 0.2,
		"stream":      false,
	}
	if cfg.Provider == "deepseek" {
		body["response_format"] = map[string]string{"type": "json_object"}
	}
	raw, status, err := doJSON(ctx, http.MethodPost, url, map[string]string{
		"Authorization": "Bearer " + cfg.APIKey,
	}, body)
	if err != nil {
		return "", err
	}
	if status < 200 || status >= 300 {
		return "", httpError(status, raw)
	}
	var resp struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return "", fmt.Errorf("解析 AI 响应失败: %w", err)
	}
	if len(resp.Choices) == 0 {
		return "", errors.New("AI 返回了空结果")
	}
	return resp.Choices[0].Message.Content, nil
}

func chatOpenAIResponses(ctx context.Context, cfg Config, system string, msgs []Message) (string, error) {
	url := cfg.BaseURL + "/responses"
	input := make([]map[string]string, 0, len(msgs))
	for _, m := range msgs {
		role := m.Role
		if role != "assistant" {
			role = "user"
		}
		input = append(input, map[string]string{"role": role, "content": m.Content})
	}
	body := map[string]any{
		"model":        cfg.Model,
		"instructions": system,
		"input":        input,
	}
	raw, status, err := doJSON(ctx, http.MethodPost, url, map[string]string{
		"Authorization": "Bearer " + cfg.APIKey,
	}, body)
	if err != nil {
		return "", err
	}
	if status < 200 || status >= 300 {
		return "", httpError(status, raw)
	}
	var resp struct {
		OutputText string `json:"output_text"`
		Output     []struct {
			Type    string `json:"type"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return "", fmt.Errorf("解析 AI 响应失败: %w", err)
	}
	if resp.OutputText != "" {
		return resp.OutputText, nil
	}
	var b strings.Builder
	for _, item := range resp.Output {
		for _, c := range item.Content {
			if c.Type == "output_text" || c.Type == "text" {
				b.WriteString(c.Text)
			}
		}
	}
	if b.Len() == 0 {
		return "", errors.New("AI 返回了空结果")
	}
	return b.String(), nil
}

func chatAnthropic(ctx context.Context, cfg Config, system string, msgs []Message) (string, error) {
	url := cfg.BaseURL
	if strings.HasSuffix(url, "/v1") {
		url += "/messages"
	} else {
		url += "/v1/messages"
	}
	conv := make([]map[string]string, 0, len(msgs))
	for _, m := range msgs {
		role := m.Role
		if role != "assistant" {
			role = "user"
		}
		conv = append(conv, map[string]string{"role": role, "content": m.Content})
	}
	body := map[string]any{
		"model":      cfg.Model,
		"max_tokens": 4096,
		"system":     system,
		"messages":   conv,
	}
	raw, status, err := doJSON(ctx, http.MethodPost, url, map[string]string{
		"x-api-key":         cfg.APIKey,
		"anthropic-version": "2023-06-01",
	}, body)
	if err != nil {
		return "", err
	}
	if status < 200 || status >= 300 {
		return "", httpError(status, raw)
	}
	var resp struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return "", fmt.Errorf("解析 AI 响应失败: %w", err)
	}
	var b strings.Builder
	for _, c := range resp.Content {
		if c.Type == "text" {
			b.WriteString(c.Text)
		}
	}
	if b.Len() == 0 {
		return "", errors.New("AI 返回了空结果")
	}
	return b.String(), nil
}

func chatGemini(ctx context.Context, cfg Config, system string, msgs []Message) (string, error) {
	url := fmt.Sprintf("%s/v1beta/models/%s:generateContent", cfg.BaseURL, cfg.Model)
	contents := make([]map[string]any, 0, len(msgs))
	for _, m := range msgs {
		role := "user"
		if m.Role == "assistant" {
			role = "model"
		}
		contents = append(contents, map[string]any{
			"role":  role,
			"parts": []map[string]string{{"text": m.Content}},
		})
	}
	body := map[string]any{
		"system_instruction": map[string]any{
			"parts": []map[string]string{{"text": system}},
		},
		"contents": contents,
		"generationConfig": map[string]any{
			"temperature":      0.2,
			"responseMimeType": "application/json",
		},
	}
	raw, status, err := doJSON(ctx, http.MethodPost, url, map[string]string{
		"x-goog-api-key": cfg.APIKey,
	}, body)
	if err != nil {
		return "", err
	}
	if status < 200 || status >= 300 {
		return "", httpError(status, raw)
	}
	var resp struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text    string `json:"text"`
					Thought bool   `json:"thought"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return "", fmt.Errorf("解析 AI 响应失败: %w", err)
	}
	if len(resp.Candidates) == 0 {
		return "", errors.New("AI 返回了空结果")
	}
	var b strings.Builder
	for _, p := range resp.Candidates[0].Content.Parts {
		if !p.Thought {
			b.WriteString(p.Text)
		}
	}
	if b.Len() == 0 {
		return "", errors.New("AI 返回了空结果")
	}
	return b.String(), nil
}

// ExtractJSON pulls the first JSON object out of a model reply (models
// sometimes wrap it in code fences or add a sentence before it).
func ExtractJSON(text string) ([]byte, error) {
	s := strings.TrimSpace(text)
	if i := strings.Index(s, "```"); i >= 0 {
		rest := s[i+3:]
		if nl := strings.Index(rest, "\n"); nl >= 0 {
			rest = rest[nl+1:]
		}
		if j := strings.Index(rest, "```"); j >= 0 {
			cand := strings.TrimSpace(rest[:j])
			if strings.HasPrefix(cand, "{") && json.Valid([]byte(cand)) {
				return []byte(cand), nil
			}
		}
	}
	// find the outermost balanced object
	start := strings.Index(s, "{")
	if start < 0 {
		return nil, errors.New("AI 回复里没有 JSON")
	}
	depth := 0
	inStr := false
	esc := false
	for i := start; i < len(s); i++ {
		c := s[i]
		if inStr {
			if esc {
				esc = false
			} else if c == '\\' {
				esc = true
			} else if c == '"' {
				inStr = false
			}
			continue
		}
		switch c {
		case '"':
			inStr = true
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				cand := s[start : i+1]
				if json.Valid([]byte(cand)) {
					return []byte(cand), nil
				}
				return nil, errors.New("AI 回复里的 JSON 无效")
			}
		}
	}
	return nil, errors.New("AI 回复里的 JSON 不完整")
}
