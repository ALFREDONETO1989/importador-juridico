/**
 * API Route: /api/parse-processes
 * Finalidade: Extrair dados estruturados de processos judiciais a partir de texto bruto.
 */

const FREE_MODELS = {
  'llama-70b': 'meta-llama/llama-3.3-70b-instruct:free',
  'gemini-flash': 'google/gemini-flash-1.5-8b',
};

function sanitizeJsonString(raw) {
  raw = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return '[]';
  raw = raw.substring(start, end + 1);
  return raw;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' });

  const { text, clientName } = req.body;
  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) return res.status(500).json({ error: 'OPENROUTER_API_KEY não configurada.' });
  if (!text) return res.status(400).json({ error: 'Texto para análise é obrigatório.' });

  const systemMessage = `Você é um analista jurídico especializado em auditoria de processos.
Sua tarefa é extrair uma lista de processos do texto fornecido.
O foco é identificar:
1. Número do Processo.
2. Requerido (Contra quem o processo foi movido).
3. Resultado para o cliente ("GANHOU" ou "PERDEU").
4. Breve motivo do desfecho.

Retorne APENAS um array JSON puro. Não explique nada.
Exemplo:
[
  {"processo": "0001234-56.2023.8.04.0001", "requerido": "Banco X", "resultado": "GANHOU", "motivo": "Danos morais procedentes"},
  {"processo": "0005678-90.2022.8.04.0001", "requerido": "Empresa Y", "resultado": "PERDEU", "motivo": "Prescrição da pretensão"}
]`;

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://importador-juridico.vercel.app',
      },
      body: JSON.stringify({
        model: 'google/gemini-flash-1.5-8b', // Ultra-fast for extraction
        messages: [
          { role: 'system', content: systemMessage },
          { role: 'user', content: `Analise os processos do cliente ${clientName || 'Giffoni & Almeida'}.\n\nTexto:\n${text}` }
        ],
        temperature: 0.1,
      })
    });

    const data = await response.json();
    const rawContent = data.choices?.[0]?.message?.content || '[]';
    const parsed = JSON.parse(sanitizeJsonString(rawContent));

    return res.status(200).json({ results: parsed });
  } catch (error) {
    console.error('[ParseProcesses] Erro:', error);
    return res.status(500).json({ error: error.message });
  }
}
