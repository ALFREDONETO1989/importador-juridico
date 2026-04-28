// Node 18+ has native fetch — no import needed

/**
 * Sanitiza string JSON com erros comuns.
 */
function sanitizeJsonString(raw) {
  raw = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = raw.indexOf('[');
  const end   = raw.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return '[]';
  raw = raw.substring(start, end + 1);

  let result = '', inString = false, escape = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escape)         { result += ch; escape = false; continue; }
    if (ch === '\\')    { escape = true; result += ch; continue; }
    if (ch === '"')     { inString = !inString; result += ch; continue; }
    if (inString) {
      if (ch === '\n')  { result += '\\n'; continue; }
      if (ch === '\r')  { result += '\\r'; continue; }
      if (ch === '\t')  { result += '\\t'; continue; }
      if (ch.charCodeAt(0) < 32) continue;
    }
    result += ch;
  }
  return result;
}

// Modelos gratuitos REAIS disponíveis no OpenRouter (verificados via API /models)
const FREE_MODELS = {
  'llama-70b':       'meta-llama/llama-3.3-70b-instruct:free',
  'hermes-405b':     'nousresearch/hermes-3-llama-3.1-405b:free',
  'gemma-31b':       'google/gemma-4-31b-it:free',
  'qwen3-coder':     'qwen/qwen3-coder:free',
  'nemotron-120b':   'nvidia/nemotron-3-super-120b-a12b:free',
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.error('[OpenRouter] OPENROUTER_API_KEY não definida!');
    return res.status(500).json({ error: 'OPENROUTER_API_KEY não encontrada no ambiente.' });
  }

  // Extrai model do body
  const modelAlias = req.body?.model || 'llama-70b';
  const model = FREE_MODELS[modelAlias] || FREE_MODELS['llama-70b'];

  const userMessage = req.body?.messages?.[0]?.content || '';
  if (!userMessage) {
    return res.status(400).json({ error: 'Campo messages[0].content obrigatório.' });
  }

  const systemMessage = `Você é um parser jurídico especializado em legislação brasileira federal e estadual.
Sua única função é extrair dispositivos legais estruturados em formato JSON.
Você possui domínio completo de: leis, códigos, decretos, portarias, resoluções, medidas provisórias, emendas constitucionais, súmulas, teses de recursos repetitivos, IAC, IRDR, enunciados FONAJE/FOAMJE/FPPC e jurisprudências.
Você NUNCA inventa texto, NUNCA completa lacunas, NUNCA omite dispositivos.
Você retorna APENAS o array JSON solicitado, sem qualquer texto antes ou depois.`;

  const payload = {
    model,
    temperature: 0.0,
    max_tokens: 8192,
    messages: [
      { role: 'system', content: systemMessage },
      { role: 'user',   content: userMessage }
    ]
  };

  console.log(`[OpenRouter] Modelo: ${model} (alias: ${modelAlias})`);

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'HTTP-Referer':  'https://importador-juridico.vercel.app',
        'X-Title':       'Importador Juridico'
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      const errMsg = data?.error?.message || data?.error || JSON.stringify(data).substring(0, 400);
      console.error(`[OpenRouter] Erro HTTP ${response.status}: ${errMsg}`);
      return res.status(response.status).json({ error: errMsg });
    }

    let rawText = data?.choices?.[0]?.message?.content || '';

    if (!rawText) {
      console.error('[OpenRouter] Resposta vazia do modelo:', model);
      return res.status(200).json({ content: [{ text: '[]' }] });
    }

    const sanitized = sanitizeJsonString(rawText);

    let parsed;
    try {
      parsed = JSON.parse(sanitized);
      if (!Array.isArray(parsed)) parsed = [];
    } catch(e) {
      console.error('[OpenRouter] JSON inválido. Raw (500 chars):', rawText.substring(0, 500));
      parsed = [];
    }

    if (data.usage) {
      console.log(`[OpenRouter] Tokens - in: ${data.usage.prompt_tokens}, out: ${data.usage.completion_tokens}`);
    }

    return res.status(200).json({
      source:  `openrouter-${modelAlias}`,
      content: [{ text: JSON.stringify(parsed) }]
    });

  } catch (error) {
    console.error('[OpenRouter] Erro de rede:', error.message);
    return res.status(500).json({ error: `Erro de rede: ${error.message}` });
  }
}
