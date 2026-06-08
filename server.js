const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "0.0.0.0";
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
const maxBodyBytes = 55 * 1024 * 1024;
const geminiTimeoutMs = Number(process.env.GEMINI_TIMEOUT_MS || 240000);

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf"
};

const server = http.createServer(async (request, response) => {
  setCors(response);

  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  try {
    if (request.url === "/api/health") {
      sendJson(response, 200, {
        ok: true,
        provider: "gemini",
        hasKey: Boolean(apiKey),
        keyLooksValid: Boolean(apiKey) && isValidGeminiKey(apiKey),
        model
      });
      return;
    }

    if (request.url === "/api/grade-ai" && request.method === "POST") {
      await handleGrade(request, response);
      return;
    }

    serveStatic(request, response);
  } catch (error) {
    sendJson(response, 500, { error: error.message || "Server error" });
  }
});

server.listen(port, host, () => {
  console.log(`Study Grader Gemini server: http://${host}:${port}`);
});

async function handleGrade(request, response) {
  if (!apiKey) {
    sendJson(response, 401, {
      error: "GEMINI_API_KEY is missing. Start the server and paste your Gemini API key."
    });
    return;
  }

  if (!isValidGeminiKey(apiKey)) {
    sendJson(response, 401, {
      error: "Gemini API key format looks wrong. Paste the full key only, not a name, project id, or masked key."
    });
    return;
  }

  const payload = await readJson(request);
  const count = clamp(Number(payload.count || 0), 1, 80);
  const answerKeyFile = payload.answerKeyFile;
  const problemFile = payload.problemFile;
  const studentInk = payload.studentInk;
  const studentInkCrops = Array.isArray(payload.studentInkCrops)
    ? payload.studentInkCrops.slice(0, 24)
    : [];
  const annotatedProblemImage = payload.annotatedProblemImage;
  const problemImageWithInk = payload.problemImageWithInk;
  const studentInkOnProblemImage = payload.studentInkOnProblemImage;

  if (!answerKeyFile?.dataUrl) {
    sendJson(response, 400, { error: "Answer key file is missing." });
    return;
  }

  if (!problemFile?.dataUrl) {
    sendJson(response, 400, { error: "Problem file is missing." });
    return;
  }

  if (!studentInk?.imageDataUrl) {
    sendJson(response, 400, { error: "Student ink layer is missing." });
    return;
  }

  const parts = [
    { text: buildPrompt(count) },
    { text: "Official answer key or solution file. Extract the expected answer for each problem." },
    geminiFilePart(answerKeyFile),
    { text: "Original problem PDF/image. The student wrote directly on top of this document in the tablet app." },
    geminiFilePart(problemFile)
  ];

  if (annotatedProblemImage?.imageDataUrl) {
    parts.push(
      { text: "If the problem file is an image, this is the visible problem page combined with the student's pen strokes." },
      geminiDataUrlPart(annotatedProblemImage.imageDataUrl)
    );
  }

  if (problemImageWithInk?.imageDataUrl) {
    parts.push(
      {
        text: [
          "Important image-specific view:",
          "This image removes the app's white margins and shows the uploaded problem image with the student's ink directly over it.",
          "Use this first when grading photographed or image-based worksheets."
        ].join("\n")
      },
      geminiDataUrlPart(problemImageWithInk.imageDataUrl)
    );
  }

  if (studentInkOnProblemImage?.imageDataUrl) {
    parts.push(
      {
        text: [
          "This is the same student's ink, cropped to the uploaded problem image coordinate system.",
          "It removes the app UI and surrounding white margins so the handwriting is larger.",
          `Image box in original app frame: ${JSON.stringify(studentInkOnProblemImage.imageBoxInFrame || {})}`
        ].join("\n")
      },
      geminiDataUrlPart(studentInkOnProblemImage.imageDataUrl)
    );
  }

  parts.push(
    {
      text: [
        "Student ink layer.",
        "The white rectangle has the same coordinate system as the visible problem page.",
        "Use stroke position and the original problem layout to build an internal answer sheet.",
        "Do not ask the user to copy answers into separate boxes."
      ].join("\n")
    },
    geminiDataUrlPart(studentInk.imageDataUrl)
  );

  if (studentInkCrops.length) {
    parts.push({
      text: [
        "Enlarged crops of the student's handwriting follow.",
        "Each crop includes its normalized location on the visible problem page.",
        "Use these crops to read Korean handwriting and then map each answer back to the matching problem by position."
      ].join("\n")
    });

    studentInkCrops.forEach((crop) => {
      parts.push({
        text: `Ink crop ${crop.index}. Normalized page box: ${JSON.stringify(crop.box)}`
      });
      parts.push(geminiDataUrlPart(crop.imageDataUrl));
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), geminiTimeoutMs);
  let geminiResponse;

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    geminiResponse = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 1800,
          responseMimeType: "application/json"
        }
      })
    });
  } catch (error) {
    if (error.name === "AbortError") {
      sendJson(response, 504, {
        error: "Gemini took too long to respond. Try a one-page image or a smaller PDF first."
      });
      return;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  const data = await geminiResponse.json().catch(() => ({}));
  if (!geminiResponse.ok) {
    const message =
      data.error?.message ||
      data.error?.details?.[0]?.reason ||
      "Gemini API request failed.";
    sendJson(response, geminiResponse.status, { error: message });
    return;
  }

  const outputText = extractGeminiText(data);
  const parsed = parseJsonOutput(outputText);
  const extractedAnswers = normalizeExtractedAnswers(
    parsed.extractedAnswers || parsed.internalAnswerSheet || parsed.answers,
    count
  );
  const results = normalizeResults(parsed.results, count, extractedAnswers);

  sendJson(response, 200, {
    provider: "gemini",
    model,
    extractedAnswers,
    results,
    raw: outputText
  });
}

function buildPrompt(count) {
  return [
    "You are an AI grader for Korean students.",
    `Grade ${count} problems.`,
    "The student did not copy answers into a separate answer sheet.",
    "The student wrote directly on top of the problem PDF/image with an S Pen.",
    "You are the middle server: first convert the ink on the PDF into an internal answer sheet, then grade it against the official answer key.",
    "",
    "Steps:",
    "1. Read the official answer key or solution file and extract expected answers by problem number.",
    "2. Align the student ink layer with the original problem layout.",
    "3. If a margin-free problem image with ink is provided, use it before the full app-frame image.",
    "4. Use the enlarged ink crops to read handwriting. Korean handwriting may be neat block letters; read Hangul, numbers, fractions, and math symbols carefully.",
    "5. The uploaded problem may be a photo of a worksheet with background, tilt, or perspective. Focus on the worksheet page and ignore surrounding objects.",
    "6. For each problem, find the final answer written near the problem, answer blank, circled value, boxed value, or final expression.",
    "7. If a crop is readable but the exact problem number is unclear, use its normalized page position and the original problem layout to infer the closest problem.",
    "8. If the ink alignment, handwriting, problem number, or answer key is unclear, use status review.",
    "9. Treat mathematically equivalent answers as correct where possible. For example, 1/2 and 0.5 are the same.",
    "10. Use correct for clearly correct, wrong for clearly incorrect, and review for uncertain cases.",
    "",
    "Return JSON only. No Markdown. No code fences.",
    "Schema:",
    "{\"extractedAnswers\":[{\"number\":1,\"actual\":\"student answer read from ink\",\"evidence\":\"short location/evidence note\",\"confidence\":\"high|medium|low\"}],\"results\":[{\"number\":1,\"actual\":\"student answer\",\"expected\":\"official answer\",\"status\":\"correct|wrong|review\",\"reason\":\"short reason\"}]}"
  ].join("\n");
}

function geminiFilePart(file) {
  return geminiDataUrlPart(file.dataUrl, file.mimeType);
}

function geminiDataUrlPart(dataUrl, fallbackMimeType = "application/octet-stream") {
  const parsed = parseDataUrl(dataUrl);
  return {
    inlineData: {
      mimeType: parsed.mimeType || fallbackMimeType,
      data: parsed.base64
    }
  };
}

function parseDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(/^data:([^;,]+)?(?:;[^,]*)?,([\s\S]*)$/);
  if (!match) {
    return {
      mimeType: "application/octet-stream",
      base64: String(dataUrl || "")
    };
  }
  return {
    mimeType: match[1] || "application/octet-stream",
    base64: match[2]
  };
}

function normalizeExtractedAnswers(answers, count) {
  const source = Array.isArray(answers) ? answers : [];
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const found = source.find((item) => Number(item.number) === number) || {};
    return {
      number,
      actual: cleanText(found.actual || found.answer || found.recognized || ""),
      evidence: cleanText(found.evidence || found.reason || ""),
      confidence: cleanText(found.confidence || "")
    };
  });
}

function normalizeResults(results, count, extractedAnswers = []) {
  const source = Array.isArray(results) ? results : [];
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const found = source.find((item) => Number(item.number) === number) || {};
    const extracted = extractedAnswers.find((item) => Number(item.number) === number) || {};
    return {
      number,
      actual: cleanText(found.actual || found.recognized || extracted.actual || ""),
      expected: cleanText(found.expected || found.answer || ""),
      status: normalizeStatus(found.status),
      reason: cleanText(found.reason || "")
    };
  });
}

function normalizeStatus(status) {
  const text = String(status || "").toLowerCase();
  if (text.includes("correct") || text.includes("맞")) return "correct";
  if (text.includes("wrong") || text.includes("틀") || text.includes("오답")) return "wrong";
  return "review";
}

function extractGeminiText(data) {
  const parts = [];
  for (const candidate of data.candidates || []) {
    for (const part of candidate.content?.parts || []) {
      if (typeof part.text === "string") parts.push(part.text);
    }
  }
  return parts.join("\n");
}

function parseJsonOutput(text) {
  const raw = String(text || "").trim();
  if (!raw) return { results: [] };

  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return { results: [] };
    try {
      return JSON.parse(match[0]);
    } catch {
      return { results: [] };
    }
  }
}

function serveStatic(request, response) {
  const url = new URL(request.url, "http://localhost");
  const decodedPath = decodeURIComponent(url.pathname);
  const requested = path.resolve(root, `.${decodedPath}`);
  const safePath = requested.startsWith(root) ? requested : root;

  fs.stat(safePath, (statError, stat) => {
    if (statError) {
      sendText(response, 404, "Not found");
      return;
    }

    const finalPath = stat.isDirectory() ? path.join(safePath, "index.html") : safePath;
    fs.readFile(finalPath, (readError, data) => {
      if (readError) {
        sendText(response, 404, "Not found");
        return;
      }

      response.writeHead(200, {
        "content-type": mime[path.extname(finalPath).toLowerCase()] || "application/octet-stream",
        "cache-control": "no-store"
      });
      response.end(data);
    });
  });
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let body = "";

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reject(new Error("Upload is too large. Try a smaller file."));
        request.destroy();
        return;
      }
      body += chunk;
    });

    request.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("Could not parse request data."));
      }
    });
    request.on("error", reject);
  });
}

function sendJson(response, status, data) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(data));
}

function sendText(response, status, text) {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(text);
}

function setCors(response) {
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  response.setHeader("access-control-allow-headers", "content-type,authorization");
}

function cleanText(value) {
  return String(value || "").trim().slice(0, 300);
}

function isValidGeminiKey(value) {
  const key = String(value || "").trim();
  return key.length >= 20 && !key.includes("...") && /^[\x20-\x7E]+$/.test(key);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
