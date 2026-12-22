// Checks that the key works and the model answers: npm run nemotron
const { NEBIUS_API_KEY: key, NEBIUS_API_URL: api, NEBIUS_MODEL: model } = process.env;
if (!key) {
  console.error("NEBIUS_API_KEY is empty. Copy .env.example to .env.local and put your key there.");
  process.exit(1);
}
const response = await fetch(`${api || "https://api.tokenfactory.nebius.com/v1"}/chat/completions`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
  signal: AbortSignal.timeout(60_000),
  body: JSON.stringify({
    model: model || "nvidia/Nemotron-3.5-Super-VL",
    max_tokens: 2000,
    messages: [{ role: "user", content: "Reply with one word: ready" }],
  }),
}).catch((error) => ({ ok: false, status: 0, text: async () => String(error.cause ?? error) }));
if (!response.ok) {
  const why = { 401: "The key is not valid.", 402: "The account has no credit.", 403: "This key may not use the model.", 404: "The model was not found." }[response.status];
  console.error(why ?? `No answer (${response.status}).`, (await response.text()).slice(0, 300));
  process.exit(1);
}
const { choices, usage } = await response.json();
console.log(`Nemotron answered: ${choices[0].message.content?.trim()} (${usage?.total_tokens} tokens)`);
