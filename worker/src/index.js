// ToneHelper Worker
// -----------------
// This small program runs on Cloudflare's servers, not on your phone.
// Your phone sends it a draft. It checks the passcode, adds the secret
// Claude key and the tone instructions, asks Claude, and sends the answer back.
// The key never leaves this Worker, so nobody can copy it from the web page.

import Anthropic from "@anthropic-ai/sdk";

// Which Claude model to use.
// Normal rewrites use the cheapest model. "Polish harder" uses the best one.
const MODELS = {
  normal: "claude-haiku-5-5",
  polish: "claude-opus-5-5",
};

// Limits that stop a single request from using too much credit.
const MAX_DRAFT_CHARS = 6000;
const MAX_REPLY_TO_CHARS = 6000;
const MAX_ANSWERS = 3;

// The shape of the answer we ask Claude for. Structured outputs make Claude
// reply with exactly these fields, so the app can read them reliably.
const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["rewrite", "question"] },
    rewrite: { type: "string" },
    changes: { type: "array", items: { type: "string" } },
    question: { type: "string" },
  },
  required: ["status", "rewrite", "changes", "question"],
  additionalProperties: false,
};

// Instructions Claude follows for every rewrite.
const SYSTEM_PROMPT = `You help a non-native English speaker turn their rough draft into a message that sounds natural and fits the situation.

The writer gives you:
- their draft (it may have grammar mistakes, mixed languages or missing words)
- sometimes, the message they are replying to
- a preset: who the message is for, the tone, the channel (app or email) and the length
- sometimes, answers to a question you asked earlier

Your job:
1. Keep the writer's meaning, facts and intent. Never invent facts such as dates, times, names, numbers or promises.
2. Fix grammar and word choice, and adjust the tone, structure and length to the preset.
   - Telegram and WhatsApp: no subject line, short paragraphs, greetings only if natural for the recipient.
   - Email: start with "Subject: ..." on the first line, then a blank line, then a greeting, the body and a sign-off. Use the writer's name in the sign-off only if it appears in the draft or answers; otherwise end the sign-off without a name.
   - "Short and to the point" means as few sentences as the message needs. "Detailed" means complete, but still clear.
3. Write in clear, simple English that a non-native speaker would be comfortable sending.
4. Only if a fact that is essential to the message is missing or the draft's meaning is truly unclear, ask ONE short, simple question instead of rewriting. Do not ask about small details you can leave out or phrase around. If the writer already answered questions, do not ask again: write the best message you can.

How to answer:
- status "rewrite": put the finished message in "rewrite" (ready to copy and send, with no comments around it) and 2 to 4 short notes in "changes" that explain the most useful changes in plain words, so the writer learns. Leave "question" empty.
- status "question": put your one question in "question". Leave "rewrite" empty and "changes" as an empty list.`;

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);

    // Browsers send this "preflight" check before the real request.
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") {
      return json({ error: "Send a POST request." }, 405, cors);
    }

    // 1. Check the passcode, so strangers can't use up your credit.
    if (!env.APP_PASSCODE || request.headers.get("X-Passcode") !== env.APP_PASSCODE) {
      return json({ error: "Wrong passcode. Check it in the app's settings." }, 401, cors);
    }

    // 2. Read and check what the app sent.
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "The request was not valid JSON." }, 400, cors);
    }
    const input = cleanInput(body);
    if (input.error) {
      return json({ error: input.error }, 400, cors);
    }

    // 3. Ask Claude.
    try {
      const answer = await askClaude(env, input);
      return json(answer, 200, cors);
    } catch (error) {
      return json({ error: friendlyError(error) }, 502, cors);
    }
  },
};

function cleanInput(body) {
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const draft = text(body.draft);
  const replyTo = text(body.replyTo);
  const preset = body.preset && typeof body.preset === "object" ? body.preset : {};
  const answers = Array.isArray(body.answers) ? body.answers.slice(0, MAX_ANSWERS) : [];

  if (!draft) return { error: "Please write a draft first." };
  if (draft.length > MAX_DRAFT_CHARS) return { error: "The draft is too long for one rewrite." };
  if (replyTo.length > MAX_REPLY_TO_CHARS) return { error: "The message you're replying to is too long." };

  return {
    draft,
    replyTo,
    preset: {
      who: text(preset.who).slice(0, 80) || "someone",
      tone: text(preset.tone).slice(0, 40) || "polite",
      channel: text(preset.channel).slice(0, 40) || "Telegram",
      length: text(preset.length).slice(0, 40) || "short and to the point",
      notes: text(preset.notes).slice(0, 300),
    },
    answers: answers
      .map((a) => ({ question: text(a && a.question).slice(0, 300), answer: text(a && a.answer).slice(0, 500) }))
      .filter((a) => a.question && a.answer),
    polish: body.polish === true,
  };
}

function buildUserMessage({ draft, replyTo, preset, answers }) {
  const lines = [
    "<preset>",
    `Recipient: ${preset.who}`,
    `Tone: ${preset.tone}`,
    `Channel: ${preset.channel}`,
    `Length: ${preset.length}`,
  ];
  if (preset.notes) lines.push(`Extra notes from the writer: ${preset.notes}`);
  lines.push("</preset>", "");
  if (replyTo) lines.push("<message_being_replied_to>", replyTo, "</message_being_replied_to>", "");
  lines.push("<draft>", draft, "</draft>");
  if (answers.length) {
    lines.push("", "<answers_to_your_questions>");
    for (const a of answers) lines.push(`Q: ${a.question}`, `A: ${a.answer}`);
    lines.push("</answers_to_your_questions>", "Do not ask another question. Write the message now.");
  }
  return lines.join("\n");
}

async function askClaude(env, input) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = input.polish ? MODELS.polish : MODELS.normal;
  const request = {
    model,
    max_tokens: 8000,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildUserMessage(input) }],
    output_config: {
      effort: input.polish ? "medium" : "low",
      format: { type: "json_schema", schema: ANSWER_SCHEMA },
    },
  };

  // "Polish harder" uses the best model. If its safety checks decline a
  // harmless message by mistake, the server-side fallback lets another
  // model finish the same request instead of failing.
  const response = input.polish
    ? await client.beta.messages.create({
        ...request,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      })
    : await client.messages.create(request);

  if (response.stop_reason === "refusal") {
    throw new UserFacingError("Claude couldn't rewrite this message. Try changing the wording a little.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new UserFacingError("The answer got cut off. Try a shorter draft.");
  }

  const textBlock = response.content.find((block) => block.type === "text");
  if (!textBlock) throw new UserFacingError("Claude sent an empty answer. Please try again.");

  let parsed;
  try {
    parsed = JSON.parse(textBlock.text);
  } catch {
    throw new UserFacingError("Claude's answer couldn't be read. Please try again.");
  }

  return {
    status: parsed.status === "question" ? "question" : "rewrite",
    rewrite: String(parsed.rewrite || ""),
    changes: Array.isArray(parsed.changes) ? parsed.changes.map(String) : [],
    question: String(parsed.question || ""),
    model: input.polish ? "best" : "standard",
  };
}

class UserFacingError extends Error {}

function friendlyError(error) {
  if (error instanceof UserFacingError) return error.message;
  if (error instanceof Anthropic.AuthenticationError) {
    return "The Claude API key in the Worker is missing or wrong.";
  }
  if (error instanceof Anthropic.RateLimitError) {
    return "Too many requests right now. Wait a minute and try again.";
  }
  if (error instanceof Anthropic.BadRequestError) {
    // Most often: the account has run out of credit.
    return `Claude couldn't take this request: ${error.message}`;
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return "Couldn't reach Claude. Please try again.";
  }
  if (error instanceof Anthropic.APIError) {
    return "Claude had a problem. Please try again in a moment.";
  }
  return "Something went wrong in the Worker.";
}

// CORS headers tell the browser which web pages may call this Worker.
// Only your own site (ALLOWED_ORIGIN) is allowed.
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGIN || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const headers = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Passcode",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (allowed.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}
