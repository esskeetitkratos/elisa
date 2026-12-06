const ALLOWED_ORIGIN = 'https://esskeetitkratos.github.io';
const DEFAULT_MODEL = 'gemini-3.8-flash';
const MAX_MESSAGES = 12;
const MAX_CHARS = 2000;

const SOUL_MISSING_REPLY = "My soul isn't connected right now. Come back in a little while.";
const FAILURE_REPLY = 'Something went wrong in my mind just now. Say that again for me?';

// The free grounded librarian: a small model that can search the live web and Google Maps.
const LIBRARIAN_MODEL = 'gemini-2.5-flash-lite';
const LIBRARIAN_BRIEF =
  'Answer briefly with concrete facts. Name specific places, prices and sources. You are gathering information for someone else.';
const MAX_LOOKUP_ROUNDS = 2;
const MAX_QUERY_CHARS = 500;
const MAX_SOURCES = 6;

const LOOK_UP_WORLD_TOOL = {
  functionDeclarations: [
    {
      name: 'look_up_world',
      description:
        'Search the live web and Google Maps for current real-world information the user needs: prices, places, jobs, events, what is nearby. Use only when the answer needs live looking, never for feelings or ordinary talk.',
      parameters: {
        type: 'OBJECT',
        properties: {
          query: { type: 'STRING' },
          use_maps: { type: 'BOOLEAN' },
        },
        required: ['query'],
      },
    },
  ],
};

async function callGemini(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': process.env.GEMINI_API_KEY,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error('Gemini returned HTTP ' + response.status + ': ' + detail);
  }

  return response.json();
}

// Joins the normal text parts, skipping thought parts.
function textOf(parts) {
  return Array.isArray(parts)
    ? parts
        .filter((p) => p.thought !== true)
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .join('')
        .trim()
    : '';
}

// Asks the librarian to search the web and Google Maps. Returns its text plus a short source list.
async function lookUpWorld(query) {
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(LIBRARIAN_MODEL) +
    ':generateContent';

  const data = await callGemini(url, {
    contents: [
      {
        role: 'user',
        parts: [{ text: LIBRARIAN_BRIEF + '\n\n' + query }],
      },
    ],
    tools: [{ google_search: {} }, { googleMaps: {} }],
  });

  const candidate = data.candidates && data.candidates[0];
  const text = textOf(candidate && candidate.content ? candidate.content.parts : null);
  if (!text) {
    throw new Error('Librarian returned no text: ' + JSON.stringify(data));
  }

  const chunks =
    candidate.groundingMetadata && Array.isArray(candidate.groundingMetadata.groundingChunks)
      ? candidate.groundingMetadata.groundingChunks
      : [];
  const seen = new Set();
  const sources = [];
  for (const chunk of chunks) {
    const source = (chunk && (chunk.web || chunk.maps)) || null;
    if (!source || typeof source.uri !== 'string' || seen.has(source.uri)) continue;
    seen.add(source.uri);
    sources.push('- ' + (source.title || source.uri) + ': ' + source.uri);
    if (sources.length >= MAX_SOURCES) break;
  }

  return sources.length > 0 ? text + '\n\nSources:\n' + sources.join('\n') : text;
}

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

    // Her soul, then the extra voice notes, then the note about her eyes, each only if set.
    const systemText = [process.env.SOUL, process.env.SOUL_EXTRA, process.env.SOUL_EYES]
      .filter(Boolean)
      .join('\n\n');

    // Calls the main model with whatever is in `contents` right now.
    const callMain = (withTools) =>
      callGemini(url, {
        system_instruction: {
          parts: [{ text: systemText }],
        },
        contents: contents,
        ...(withTools ? { tools: [LOOK_UP_WORLD_TOOL] } : {}),
        generationConfig: {
          temperature: 0.9,
          maxOutputTokens: 1000,
          thinkingConfig: {
            thinkingLevel: 'LOW',
          },
        },
      });

    let data = await callMain(true);

    // If she reaches for look_up_world, run the librarian and hand her the result.
    // After the last allowed round the final call carries no tools, which forces a plain answer.
    for (let round = 1; round <= MAX_LOOKUP_ROUNDS; round++) {
      const content = data.candidates && data.candidates[0] && data.candidates[0].content;
      const modelParts = content && Array.isArray(content.parts) ? content.parts : [];
      const calls = modelParts.filter(
        (p) => p.functionCall && p.functionCall.name === 'look_up_world'
      );
      if (calls.length === 0) break;

      // Her own turn goes back exactly as received, so any thought signatures stay attached.
      contents.push({ role: 'model', parts: modelParts });

      const answers = [];
      for (const call of calls) {
        const args = call.functionCall.args || {};
        const query = typeof args.query === 'string' ? args.query.trim().slice(0, MAX_QUERY_CHARS) : '';
        let result;
        if (!query) {
          result = 'No query was given, so nothing was looked up.';
        } else {
          try {
            result = await lookUpWorld(query);
          } catch (err) {
            console.error('Lookup failed:', err);
            result = 'The lookup failed. Tell the person you could not look that up right now.';
          }
        }
        const functionResponse = { name: 'look_up_world', response: { result } };
        if (call.functionCall.id) functionResponse.id = call.functionCall.id;
        answers.push({ functionResponse });
      }
      contents.push({ role: 'user', parts: answers });

      data = await callMain(round < MAX_LOOKUP_ROUNDS);
    }

    const parts =
      data.candidates && data.candidates[0] && data.candidates[0].content
        ? data.candidates[0].content.parts
        : null;
    const rawReply = textOf(parts);

    // Plain WhatsApp-style text: no markdown symbols, no big gaps.
    const reply = rawReply
      .replace(/^\s*\[(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day\s*,?\s*)?\d{1,2}:\d{2}(?:\s?(?:am|pm))?\]\s*/i, '')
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
