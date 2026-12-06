const ALLOWED_ORIGIN = 'https://esskeetitkratos.github.io';
const DEFAULT_MODEL = 'gemini-3.8-flash';
const MAX_MESSAGES = 12;
const MAX_CHARS = 2000;

const SOUL_MISSING_REPLY = "My soul isn't connected right now. Come back in a little while.";
const FAILURE_REPLY = 'Something went wrong in my mind just now. Say that again for me?';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (req.headers.origin !== ALLOWED_ORIGIN) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Vary', 'Origin');

  // Parse and validate the request body.
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (err) {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
  }

  const incoming = body && body.messages;
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return res.status(400).json({ error: 'messages is required' });
  }

  const messages = incoming
    .filter(
      (m) =>
        m &&
        (m.role === 'user' || m.role === 'elisa') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));

  // Gemini's first turn must be from the user, so drop leading Elisa messages.
  while (messages.length > 0 && messages[0].role === 'elisa') {
    messages.shift();
  }

  if (messages.length === 0) {
    return res.status(400).json({ error: 'messages is required' });
  }

  if (!process.env.SOUL) {
    console.error('SOUL environment variable is not set. Not calling Gemini.');
    return res.status(200).json({ reply: SOUL_MISSING_REPLY });
  }

  try {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY environment variable is not set');
    }

    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) +
      ':generateContent';

    let contents = messages.map((m) => ({
      role: m.role === 'elisa' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    console.error('Debug contents: ' + JSON.stringify(contents).slice(0, 2000));

    // Merge consecutive turns that have the same role.
    const merged = [];
    for (const turn of contents) {
      const previous = merged[merged.length - 1];
      if (previous && previous.role === turn.role) {
        previous.parts[0].text += '\n\n' + turn.parts[0].text;
      } else {
        merged.push({ role: turn.role, parts: [{ text: turn.parts[0].text }] });
      }
    }
    contents = merged;

    // The last turn must come from the user.
    while (contents.length > 0 && contents[contents.length - 1].role === 'model') {
      contents.pop();
    }

    if (contents.length === 0) {
      return res.status(400).json({ error: 'messages is required' });
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [
            {
              text: process.env.SOUL_EXTRA
                ? process.env.SOUL + '\n\n' + process.env.SOUL_EXTRA
                : process.env.SOUL,
            },
          ],
        },
        contents: contents,
        generationConfig: {
          temperature: 0.9,
          maxOutputTokens: 1000,
          thinkingConfig: {
            thinkingLevel: 'LOW',
          },
        },
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error('Gemini returned HTTP ' + response.status + ': ' + detail);
    }

    const data = await response.json();
    const parts =
      data.candidates && data.candidates[0] && data.candidates[0].content
        ? data.candidates[0].content.parts
        : null;
    const rawReply = Array.isArray(parts)
      ? parts
          .filter((p) => p.thought !== true)
          .map((p) => (typeof p.text === 'string' ? p.text : ''))
          .join('')
          .trim()
      : '';

    // Plain WhatsApp-style text: no markdown symbols, no big gaps.
    const reply = rawReply
      .replace(/^\s*\[\d{1,2}:\d{2}(?:\s?(?:am|pm))?\]\s*/i, '')
      .replace(/[`*#]/g, '')
      .replace(/\n{2,}/g, '\n')
      .replace(/ {2,}/g, ' ')
      .trim();

    if (!reply) {
      throw new Error('Gemini response had no text: ' + JSON.stringify(data));
    }

    return res.status(200).json({ reply });
  } catch (err) {
    console.error('Chat request failed:', err);
    return res.status(200).json({ reply: FAILURE_REPLY });
  }
}
