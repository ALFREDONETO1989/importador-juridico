// Node 18+ has native fetch — no import needed

/**
 * Sanitiza uma string de JSON com erros comuns (quebras de linha literais
 * dentro de strings, aspas não escapadas) para torná-la parseável.
 */
function sanitizeJsonString(raw) {
  raw = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();

  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return '[]';
  raw = raw.substring(start, end + 1);

  let result = '';
  let inString = false;
  let escape = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];

    if (escape) {
      result += ch;
      escape = false;
      continue;
    }

    if (ch === '\\') {
      escape = true;
      result += ch;
      continue;
    }

    if (ch === '"') {
      inString = !inString;
      result += ch;
      continue;
    }

    if (inString) {
      if (ch === '\n') { result += '\\n'; continue; }
      if (ch === '\r') { result += '\\r'; continue; }
      if (ch === '\t') { result += '\\t'; continue; }
    }

    result += ch;
  }

  return result;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: 'Configuração ausente: ANTHROPIC_API_KEY não encontrada no ambiente.' });
  }

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(req.body)
    });

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json(data);
    }

    // Sanitiza o JSON retornado pelo Claude também
    const rawText = data.content && data.content[0] ? data.content[0].text : '';
    const sanitized = sanitizeJsonString(rawText);

    let parsed;
    try {
      parsed = JSON.parse(sanitized);
    } catch (e) {
      console.error('[Claude Proxy] JSON inválido mesmo após sanitização. Enviando [].');
      console.error('[Claude Proxy] Raw:', rawText.substring(0, 500));
      parsed = [];
    }

    return res.status(200).json({
      content: [{ text: JSON.stringify(parsed) }]
    });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}