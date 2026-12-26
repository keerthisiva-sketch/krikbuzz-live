const env = require("../config/env");

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

// Call Gemini generateContent using built-in fetch with a strict timeout
async function generateText({
  systemInstruction,
  prompt,
  json = false,
  timeoutMs = 8000,
  apiKey = env.GEMINI_API_KEY,
  model = env.GEMINI_MODEL,
  fetchImpl = fetch,
}) {
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    ...(systemInstruction
      ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
      : {}),
    ...(json
      ? { generationConfig: { responseMimeType: "application/json" } }
      : {}),
  };

  try {
    const url = `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Gemini request failed with HTTP ${res.status}`);
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || "").join("").trim();

    if (!text) {
      throw new Error("Gemini returned an empty response");
    }

    return text;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { generateText };
