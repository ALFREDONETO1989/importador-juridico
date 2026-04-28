// Node 18+ has native fetch — no import needed

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { messages, systemInstruction, model = 'llama-3.3-70b-versatile' } = req.body;

  if (!process.env.GROQ_API_KEY) {
    return res.status(500).json({ error: 'GROQ_API_KEY não encontrada no servidor.' });
  }

  try {
    const formattedMessages = [];
    if (systemInstruction) {
      formattedMessages.push({ role: 'system', content: systemInstruction });
    }
    formattedMessages.push(...messages);

    const payload = {
      model: model,
      messages: formattedMessages,
      temperature: 0.1,
      response_format: { type: "json_object" }
    };

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.GROQ_API_KEY}`
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
        const errText = await response.text();
        return res.status(response.status).json({ error: errText || 'Groq API error' });
    }

    const data = await response.json();
    const content = data.choices && data.choices[0] && data.choices[0].message.content;

    res.status(200).json({ content });
  } catch (error) {
    console.error('Groq Error:', error);
    res.status(500).json({ error: error.message });
  }
}
