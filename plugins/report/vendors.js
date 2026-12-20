'use strict';
// LLM presets. Everything except `anthropic` and `azure` speaks the OpenAI /chat/completions protocol.
module.exports = [
  { id: 'anthropic', label: 'Anthropic (Claude)', protocol: 'anthropic', endpoint: 'https://api.anthropic.com', model: 'claude-sonnet-5-5' },
  { id: 'openai', label: 'OpenAI', protocol: 'openai', endpoint: 'https://api.openai.com/v1', model: 'gpt-5' },
  { id: 'gemini', label: 'Google Gemini', protocol: 'openai', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-pro' },
  { id: 'deepseek', label: 'DeepSeek', protocol: 'openai', endpoint: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'azure', label: 'Microsoft Azure OpenAI', protocol: 'azure', endpoint: 'https://<resource>.openai.azure.com/openai/deployments/<deployment>', model: '<deployment>',
    note: 'Microsoft Copilot itself has no public API; Azure OpenAI is the Microsoft option. The endpoint must include the deployment.' },
  { id: 'xai', label: 'xAI (Grok)', protocol: 'openai', endpoint: 'https://api.x.ai/v1', model: 'grok-4' },
  { id: 'mistral', label: 'Mistral AI', protocol: 'openai', endpoint: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' },
  { id: 'groq', label: 'Groq', protocol: 'openai', endpoint: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  { id: 'openrouter', label: 'OpenRouter', protocol: 'openai', endpoint: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-5-5' },
  { id: 'together', label: 'Together AI', protocol: 'openai', endpoint: 'https://api.together.xyz/v1', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' },
  { id: 'perplexity', label: 'Perplexity', protocol: 'openai', endpoint: 'https://api.perplexity.ai', model: 'sonar-pro' },
  { id: 'cohere', label: 'Cohere', protocol: 'openai', endpoint: 'https://api.cohere.ai/compatibility/v1', model: 'command-a-03-2025' },
  { id: 'ollama', label: 'Ollama (local)', protocol: 'openai', endpoint: 'http://localhost:11434/v1', model: 'llama3.1' },
  { id: 'lmstudio', label: 'LM Studio (local)', protocol: 'openai', endpoint: 'http://localhost:1234/v1', model: 'local-model' },
  { id: 'vllm', label: 'vLLM / other OpenAI-compatible', protocol: 'openai', endpoint: 'http://localhost:8000/v1', model: 'model-name' },
];
