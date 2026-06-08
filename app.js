const STORAGE_KEY = "study-grader-direct-pdf-v1";
const AI_ENDPOINT = location.protocol === "file:"
  ? "http://127.0.0.1:8787/api/grade-ai"
  : "./api/grade-ai";
const HEALTH_ENDPOINT = location.protocol === "file:"
  ? "http://127.0.0.1:8787/api/health"
  : "./api/health";
const CAPTURE_WIDTH = 1600;
const CAPTURE_MIN_HEIGHT = 760;
const CAPTURE_QUALITY = 0.82;
const MAX_INK_CROPS = 24;
const SLOW_FILE_BYTES = 8 * 1024 * 1024;

const state = {
  count: 20,
  results: [],
  extractedAnswers: [],
  problemFile: null,
  answerFile: null,
  fileUrl: "",
  fileName: "",
  fileType: "",
  mode: "pan",
  penColor: "#111827",
  penWidth: 5,
  strokes: [],
  drawing: null,
  installPrompt: null
};

const el = {
  installBtn: document.getElementById("installBtn"),
  saveBtn: document.getElementById("saveBtn"),
  loadBtn: document.getElementById("loadBtn"),
  fileInput: document.getElementById("fileInput"),
  fileName: document.getElementById("fileName"),
  openFileBtn: document.getElementById("openFileBtn"),
  panModeBtn: document.getElementById("panModeBtn"),
  drawModeBtn: document.getElementById("drawModeBtn"),
  eraseModeBtn: document.getElementById("eraseModeBtn"),
  penWidth: document.getElementById("penWidth"),
  penWidthValue: document.getElementById("penWidthValue"),
  undoBtn: document.getElementById("undoBtn"),
  clearInkBtn: document.getElementById("clearInkBtn"),
  paperFrame: document.getElementById("paperFrame"),
  emptyState: document.getElementById("emptyState"),
  pdfFrame: document.getElementById("pdfFrame"),
  imagePreview: document.getElementById("imagePreview"),
  inkCanvas: document.getElementById("inkCanvas"),
  aiStatus: document.getElementById("aiStatus"),
  questionCount: document.getElementById("questionCount"),
  answerFileInput: document.getElementById("answerFileInput"),
  answerFileName: document.getElementById("answerFileName"),
  gradeBtn: document.getElementById("gradeBtn"),
  answerCount: document.getElementById("answerCount"),
  extractedSheet: document.getElementById("extractedSheet"),
  clearAnswersBtn: document.getElementById("clearAnswersBtn"),
  scoreText: document.getElementById("scoreText"),
  correctText: document.getElementById("correctText"),
  wrongText: document.getElementById("wrongText"),
  reviewText: document.getElementById("reviewText"),
  exportCsvBtn: document.getElementById("exportCsvBtn"),
  copyNotesBtn: document.getElementById("copyNotesBtn"),
  wrongNotes: document.getElementById("wrongNotes"),
  toast: document.getElementById("toast")
};

const ctx = el.inkCanvas.getContext("2d");

function init() {
  state.count = Number(el.questionCount.value || 20);
  setMode("pan");
  updatePenWidthLabel();
  resizeCanvas();
  bindEvents();
  checkAiServer();

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

function bindEvents() {
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.installPrompt = event;
    el.installBtn.hidden = false;
  });

  el.installBtn.addEventListener("click", async () => {
    if (!state.installPrompt) return;
    state.installPrompt.prompt();
    await state.installPrompt.userChoice;
    state.installPrompt = null;
    el.installBtn.hidden = true;
  });

  el.saveBtn.addEventListener("click", saveSession);
  el.loadBtn.addEventListener("click", loadSession);
  el.fileInput.addEventListener("change", handleProblemFile);
  el.answerFileInput.addEventListener("change", handleAnswerFile);
  el.openFileBtn.addEventListener("click", () => {
    if (state.fileUrl) window.open(state.fileUrl, "_blank", "noopener");
  });

  el.panModeBtn.addEventListener("click", () => setMode("pan"));
  el.drawModeBtn.addEventListener("click", () => setMode("draw"));
  el.eraseModeBtn.addEventListener("click", () => setMode("erase"));

  document.querySelectorAll(".swatch").forEach((button) => {
    button.addEventListener("click", () => {
      state.penColor = button.dataset.color;
      document.querySelectorAll(".swatch").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      if (state.mode === "erase") setMode("draw");
    });
  });

  el.penWidth.addEventListener("input", () => {
    state.penWidth = Number(el.penWidth.value);
    updatePenWidthLabel();
  });

  el.questionCount.addEventListener("input", () => {
    state.count = clamp(Number(el.questionCount.value || 1), 1, 80);
    el.answerCount.textContent = `AI가 ${state.count}문항 기준으로 추출`;
  });

  el.undoBtn.addEventListener("click", () => {
    state.strokes.pop();
    redrawInk();
  });

  el.clearInkBtn.addEventListener("click", clearInk);
  el.clearAnswersBtn.addEventListener("click", clearInk);

  el.inkCanvas.addEventListener("pointerdown", startStroke);
  el.inkCanvas.addEventListener("pointermove", moveStroke);
  el.inkCanvas.addEventListener("pointerup", endStroke);
  el.inkCanvas.addEventListener("pointercancel", endStroke);
  el.inkCanvas.addEventListener("lostpointercapture", endStroke);

  el.gradeBtn.addEventListener("click", gradeWithAi);
  el.exportCsvBtn.addEventListener("click", exportCsv);
  el.copyNotesBtn.addEventListener("click", copyWrongNotes);
}

async function checkAiServer() {
  try {
    const response = await fetch(HEALTH_ENDPOINT, { cache: "no-store" });
    if (!response.ok) throw new Error("offline");
    const data = await response.json();
    const provider = data.provider === "gemini" ? "Gemini" : "AI";
    if (!data.hasKey) {
      el.aiStatus.textContent = `${provider} 서버 연결됨, API 키 필요`;
    } else if (data.keyLooksValid === false) {
      el.aiStatus.textContent = `${provider} 키 형식 확인 필요`;
    } else {
      el.aiStatus.textContent = `${provider} 서버 연결됨`;
    }
  } catch {
    el.aiStatus.textContent = "AI 서버 꺼짐";
  }
}

async function handleProblemFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (state.fileUrl) URL.revokeObjectURL(state.fileUrl);
  state.fileUrl = URL.createObjectURL(file);
  state.fileName = file.name;
  state.fileType = file.type;
  state.problemFile = await fileToPayload(file);

  el.fileName.textContent = file.name;
  el.openFileBtn.disabled = false;
  el.emptyState.hidden = true;
  el.pdfFrame.hidden = true;
  el.imagePreview.hidden = true;

  if (file.type.startsWith("image/")) {
    el.imagePreview.src = state.fileUrl;
    el.imagePreview.hidden = false;
  } else {
    el.pdfFrame.src = state.fileUrl;
    el.pdfFrame.hidden = false;
  }

  resizeCanvas();
  if (!warnLargeFile(file)) toast("문제지를 불러왔습니다.");
}

async function handleAnswerFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  state.answerFile = await fileToPayload(file);
  el.answerFileName.textContent = file.name;
  if (!warnLargeFile(file)) toast("정답지를 불러왔습니다.");
}

function fileToPayload(file) {
  if (file.type.startsWith("image/")) {
    return imageFileToPayload(file);
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        dataUrl: reader.result
      });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function imageFileToPayload(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(url);
      const maxSide = 1500;
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve({
        name: file.name.replace(/\.[^.]+$/, ".jpg"),
        mimeType: "image/jpeg",
        dataUrl: canvas.toDataURL("image/jpeg", CAPTURE_QUALITY)
      });
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("이미지를 읽을 수 없습니다."));
    };

    image.src = url;
  });
}

function warnLargeFile(file) {
  if (file.size > SLOW_FILE_BYTES) {
    toast("파일이 커서 AI 응답이 느릴 수 있습니다. 가능하면 한 페이지 이미지로 테스트해보세요.");
    return true;
  }
  return false;
}

function setMode(mode) {
  state.mode = mode;
  el.inkCanvas.classList.toggle("drawing", mode !== "pan");
  el.panModeBtn.classList.toggle("active", mode === "pan");
  el.drawModeBtn.classList.toggle("active", mode === "draw");
  el.eraseModeBtn.classList.toggle("active", mode === "erase");
}

function updatePenWidthLabel() {
  if (el.penWidthValue) {
    el.penWidthValue.textContent = Number(state.penWidth).toFixed(1);
  }
}

function resizeCanvas() {
  const rect = el.paperFrame.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  el.inkCanvas.width = Math.max(1, Math.floor(rect.width * ratio));
  el.inkCanvas.height = Math.max(1, Math.floor(rect.height * ratio));
  el.inkCanvas.style.width = `${rect.width}px`;
  el.inkCanvas.style.height = `${rect.height}px`;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  redrawInk();
}

function getCanvasPoint(event) {
  const rect = el.inkCanvas.getBoundingClientRect();
  const x = clamp((event.clientX - rect.left) / rect.width, 0, 1);
  const y = clamp((event.clientY - rect.top) / rect.height, 0, 1);
  return { x, y, pressure: event.pressure || 0.5 };
}

function startStroke(event) {
  if (state.mode === "pan") return;
  event.preventDefault();
  el.inkCanvas.setPointerCapture(event.pointerId);
  state.drawing = {
    color: state.mode === "erase" ? "transparent" : state.penColor,
    width: state.mode === "erase" ? Math.max(18, state.penWidth * 3) : state.penWidth,
    mode: state.mode,
    points: [getCanvasPoint(event)]
  };
}

function moveStroke(event) {
  if (!state.drawing) return;
  event.preventDefault();
  state.drawing.points.push(getCanvasPoint(event));
  redrawInk();
  renderStroke(ctx, el.inkCanvas, state.drawing);
}

function endStroke() {
  if (!state.drawing) return;
  if (state.drawing.points.length > 1) {
    state.strokes.push(state.drawing);
  }
  state.drawing = null;
  redrawInk();
}

function redrawInk() {
  const rect = el.inkCanvas.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, rect.height);
  state.strokes.forEach((stroke) => renderStroke(ctx, el.inkCanvas, stroke));
}

function renderStroke(context, canvas, stroke) {
  const rect = canvas.getBoundingClientRect();
  renderStrokeToContext(context, rect.width, rect.height, stroke);
}

function renderStrokeToContext(context, width, height, stroke, widthScale = 1) {
  const points = stroke.points;
  if (points.length < 2) return;

  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = stroke.width * widthScale;
  context.globalCompositeOperation = stroke.mode === "erase" ? "destination-out" : "source-over";
  context.strokeStyle = stroke.mode === "erase" ? "rgba(0,0,0,1)" : stroke.color;
  context.beginPath();
  context.moveTo(points[0].x * width, points[0].y * height);

  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const midX = ((current.x + next.x) / 2) * width;
    const midY = ((current.y + next.y) / 2) * height;
    context.quadraticCurveTo(current.x * width, current.y * height, midX, midY);
  }

  const last = points[points.length - 1];
  context.lineTo(last.x * width, last.y * height);
  context.stroke();
  context.restore();
}

function clearInk() {
  state.strokes = [];
  state.results = [];
  state.extractedAnswers = [];
  redrawInk();
  renderExtractedSheet([]);
  resetResults();
  toast("PDF 위 필기를 지웠습니다.");
}

function captureInkOverlay() {
  const rect = el.paperFrame.getBoundingClientRect();
  const width = CAPTURE_WIDTH;
  const height = Math.max(CAPTURE_MIN_HEIGHT, Math.round(width * rect.height / rect.width));
  const canvas = renderInkCanvas(width, height, true);

  return {
    imageDataUrl: canvas.toDataURL("image/png"),
    width,
    height,
    hasInk: state.strokes.some((stroke) => stroke.mode !== "erase")
  };
}

function renderInkCanvas(width, height, withHeader) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);

  if (withHeader) {
    context.strokeStyle = "#9ca3af";
    context.lineWidth = 4;
    context.strokeRect(2, 2, width - 4, height - 4);
    context.fillStyle = "#64748b";
    context.font = "700 30px Segoe UI, sans-serif";
    context.fillText("student ink layer over problem PDF", 28, 44);
  }

  state.strokes.forEach((stroke) => {
    renderStrokeToContext(context, width, height, stroke, width / el.paperFrame.getBoundingClientRect().width);
  });

  return canvas;
}

function captureInkCrops() {
  const rect = el.paperFrame.getBoundingClientRect();
  const fullWidth = CAPTURE_WIDTH;
  const fullHeight = Math.max(CAPTURE_MIN_HEIGHT, Math.round(fullWidth * rect.height / rect.width));
  const fullCanvas = renderInkCanvas(fullWidth, fullHeight, false);
  const clusters = getInkClusters().slice(0, MAX_INK_CROPS);

  return clusters.map((cluster, index) => {
    const cropWidth = 900;
    const cropHeight = 320;
    const sx = Math.max(0, Math.floor(cluster.minX * fullWidth));
    const sy = Math.max(0, Math.floor(cluster.minY * fullHeight));
    const sw = Math.max(1, Math.ceil((cluster.maxX - cluster.minX) * fullWidth));
    const sh = Math.max(1, Math.ceil((cluster.maxY - cluster.minY) * fullHeight));
    const canvas = document.createElement("canvas");
    canvas.width = cropWidth;
    canvas.height = cropHeight;
    const context = canvas.getContext("2d");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, cropWidth, cropHeight);
    context.fillStyle = "#64748b";
    context.font = "700 22px Segoe UI, sans-serif";
    context.fillText(
      `ink crop ${index + 1} / page box x:${cluster.minX.toFixed(2)} y:${cluster.minY.toFixed(2)}`,
      18,
      32
    );

    const maxDrawWidth = cropWidth - 36;
    const maxDrawHeight = cropHeight - 62;
    const scale = Math.min(maxDrawWidth / sw, maxDrawHeight / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (cropWidth - dw) / 2;
    const dy = 48 + (maxDrawHeight - dh) / 2;
    context.drawImage(fullCanvas, sx, sy, sw, sh, dx, dy, dw, dh);

    return {
      index: index + 1,
      imageDataUrl: canvas.toDataURL("image/png"),
      box: {
        minX: round(cluster.minX),
        minY: round(cluster.minY),
        maxX: round(cluster.maxX),
        maxY: round(cluster.maxY)
      }
    };
  });
}

function getInkClusters() {
  const boxes = state.strokes
    .filter((stroke) => stroke.mode !== "erase")
    .map(strokeBounds)
    .filter(Boolean)
    .map((box) => expandBox(box, 0.025, 0.025));

  const clusters = [];
  boxes.forEach((box) => {
    let merged = false;
    for (const cluster of clusters) {
      if (boxesTouch(cluster, box, 0.035, 0.045)) {
        mergeBox(cluster, box);
        merged = true;
        break;
      }
    }
    if (!merged) clusters.push({ ...box });
  });

  let changed = true;
  while (changed) {
    changed = false;
    for (let outer = 0; outer < clusters.length; outer += 1) {
      for (let inner = outer + 1; inner < clusters.length; inner += 1) {
        if (boxesTouch(clusters[outer], clusters[inner], 0.035, 0.045)) {
          mergeBox(clusters[outer], clusters[inner]);
          clusters.splice(inner, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }

  return clusters.sort((a, b) => (a.minY - b.minY) || (a.minX - b.minX));
}

function strokeBounds(stroke) {
  if (!stroke.points?.length) return null;
  const xs = stroke.points.map((point) => point.x);
  const ys = stroke.points.map((point) => point.y);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys)
  };
}

function expandBox(box, xMargin, yMargin) {
  return {
    minX: clamp(box.minX - xMargin, 0, 1),
    minY: clamp(box.minY - yMargin, 0, 1),
    maxX: clamp(box.maxX + xMargin, 0, 1),
    maxY: clamp(box.maxY + yMargin, 0, 1)
  };
}

function boxesTouch(a, b, xGap, yGap) {
  return a.minX <= b.maxX + xGap &&
    a.maxX + xGap >= b.minX &&
    a.minY <= b.maxY + yGap &&
    a.maxY + yGap >= b.minY;
}

function mergeBox(target, source) {
  target.minX = Math.min(target.minX, source.minX);
  target.minY = Math.min(target.minY, source.minY);
  target.maxX = Math.max(target.maxX, source.maxX);
  target.maxY = Math.max(target.maxY, source.maxY);
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

function captureAnnotatedProblemImage() {
  if (el.imagePreview.hidden || !el.imagePreview.complete || !el.imagePreview.naturalWidth) {
    return null;
  }

  const rect = el.paperFrame.getBoundingClientRect();
  const width = CAPTURE_WIDTH;
  const height = Math.max(CAPTURE_MIN_HEIGHT, Math.round(width * rect.height / rect.width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);

  const imageRatio = el.imagePreview.naturalWidth / el.imagePreview.naturalHeight;
  const frameRatio = width / height;
  let drawWidth = width;
  let drawHeight = height;
  let drawX = 0;
  let drawY = 0;

  if (imageRatio > frameRatio) {
    drawHeight = width / imageRatio;
    drawY = (height - drawHeight) / 2;
  } else {
    drawWidth = height * imageRatio;
    drawX = (width - drawWidth) / 2;
  }

  context.drawImage(el.imagePreview, drawX, drawY, drawWidth, drawHeight);
  state.strokes.forEach((stroke) => {
    renderStrokeToContext(context, width, height, stroke, width / rect.width);
  });

  return {
    imageDataUrl: canvas.toDataURL("image/jpeg", CAPTURE_QUALITY),
    width,
    height
  };
}

function captureProblemImageWithInk() {
  if (el.imagePreview.hidden || !el.imagePreview.complete || !el.imagePreview.naturalWidth) {
    return null;
  }

  const frameRect = el.paperFrame.getBoundingClientRect();
  const imageRect = getDisplayedImageRect();
  if (!imageRect) return null;

  const aspect = imageRect.width / imageRect.height;
  const width = 1600;
  const height = Math.max(900, Math.round(width / aspect));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(el.imagePreview, 0, 0, width, height);

  context.save();
  context.translate((-imageRect.left / imageRect.width) * width, (-imageRect.top / imageRect.height) * height);
  state.strokes.forEach((stroke) => {
    renderStrokeToContext(
      context,
      frameRect.width * (width / imageRect.width),
      frameRect.height * (height / imageRect.height),
      stroke,
      width / imageRect.width
    );
  });
  context.restore();

  return {
    imageDataUrl: canvas.toDataURL("image/png"),
    width,
    height,
    imageBoxInFrame: normalizeRect(imageRect, frameRect)
  };
}

function captureInkOnProblemImage() {
  if (el.imagePreview.hidden || !el.imagePreview.complete || !el.imagePreview.naturalWidth) {
    return null;
  }

  const frameRect = el.paperFrame.getBoundingClientRect();
  const imageRect = getDisplayedImageRect();
  if (!imageRect) return null;

  const aspect = imageRect.width / imageRect.height;
  const width = 1600;
  const height = Math.max(900, Math.round(width / aspect));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "#9ca3af";
  context.lineWidth = 4;
  context.strokeRect(2, 2, width - 4, height - 4);
  context.fillStyle = "#64748b";
  context.font = "700 30px Segoe UI, sans-serif";
  context.fillText("student ink cropped to uploaded problem image", 28, 44);

  context.save();
  context.translate((-imageRect.left / imageRect.width) * width, (-imageRect.top / imageRect.height) * height);
  state.strokes.forEach((stroke) => {
    renderStrokeToContext(
      context,
      frameRect.width * (width / imageRect.width),
      frameRect.height * (height / imageRect.height),
      stroke,
      width / imageRect.width
    );
  });
  context.restore();

  return {
    imageDataUrl: canvas.toDataURL("image/png"),
    width,
    height,
    imageBoxInFrame: normalizeRect(imageRect, frameRect)
  };
}

function getDisplayedImageRect() {
  if (el.imagePreview.hidden || !el.imagePreview.naturalWidth || !el.imagePreview.naturalHeight) {
    return null;
  }

  const frameRect = el.paperFrame.getBoundingClientRect();
  const frameRatio = frameRect.width / frameRect.height;
  const imageRatio = el.imagePreview.naturalWidth / el.imagePreview.naturalHeight;
  let width = frameRect.width;
  let height = frameRect.height;
  let left = 0;
  let top = 0;

  if (imageRatio > frameRatio) {
    height = width / imageRatio;
    top = (frameRect.height - height) / 2;
  } else {
    width = height * imageRatio;
    left = (frameRect.width - width) / 2;
  }

  return { left, top, width, height };
}

function normalizeRect(rect, frameRect) {
  return {
    left: round(rect.left / frameRect.width),
    top: round(rect.top / frameRect.height),
    width: round(rect.width / frameRect.width),
    height: round(rect.height / frameRect.height)
  };
}

async function gradeWithAi() {
  state.count = clamp(Number(el.questionCount.value || 1), 1, 80);

  if (!state.problemFile) {
    toast("문제지 PDF/이미지를 먼저 올려주세요.");
    return;
  }

  if (!state.answerFile) {
    toast("정답지 PDF/이미지를 먼저 올려주세요.");
    return;
  }

  if (!state.strokes.length) {
    toast("문제 PDF 위에 S펜으로 답을 적어주세요.");
    return;
  }

  const payload = {
    count: state.count,
    problemFile: state.problemFile,
    answerKeyFile: state.answerFile,
    studentInk: captureInkOverlay(),
    studentInkCrops: captureInkCrops(),
    annotatedProblemImage: captureAnnotatedProblemImage(),
    problemImageWithInk: captureProblemImageWithInk(),
    studentInkOnProblemImage: captureInkOnProblemImage()
  };

  el.gradeBtn.disabled = true;
  el.gradeBtn.textContent = "AI 채점 중";
  el.aiStatus.textContent = "빠른 모드로 PDF 필기를 답안표로 변환 중";

  let timeout = null;
  try {
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), 260000);
    const response = await fetch(AI_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timeout);
    timeout = null;

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || "AI 채점에 실패했습니다.");
    }

    state.extractedAnswers = data.extractedAnswers || [];
    state.results = data.results || [];
    renderExtractedSheet(state.extractedAnswers, state.results);
    updateScore(state.results);
    renderWrongNotes(state.results);
    el.aiStatus.textContent = "AI 채점 완료";
    toast("PDF 필기 채점이 끝났습니다.");
  } catch (error) {
    el.aiStatus.textContent = "AI 서버 확인 필요";
    let message = error.message;
    if (error.name === "AbortError") {
      message = "응답 시간이 너무 깁니다. PDF 대신 한 페이지 이미지로 먼저 테스트해보세요.";
    } else if (error.message.includes("Failed to fetch")) {
      message = "AI 서버를 실행해야 합니다.";
    }
    toast(message);
  } finally {
    if (timeout) clearTimeout(timeout);
    el.gradeBtn.disabled = false;
    el.gradeBtn.textContent = "AI 채점";
  }
}

function renderExtractedSheet(extractedAnswers = [], results = []) {
  el.extractedSheet.innerHTML = "";

  if (!extractedAnswers.length && !results.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "AI 채점 후 PDF 위 필기에서 읽은 답이 여기에 표시됩니다.";
    el.extractedSheet.append(empty);
    el.answerCount.textContent = "AI가 PDF 필기에서 추출";
    return;
  }

  const count = Math.max(extractedAnswers.length, results.length, state.count);
  el.answerCount.textContent = `${count}문항 중간 답안표`;

  for (let index = 0; index < count; index += 1) {
    const number = index + 1;
    const extracted = extractedAnswers.find((item) => Number(item.number) === number) || {};
    const result = results.find((item) => Number(item.number) === number) || {};
    const status = normalizeStatus(result.status || extracted.status);
    const actual = result.actual || extracted.actual || "";
    const expected = result.expected || "";

    const row = document.createElement("div");
    row.className = `extract-row ${status}`;

    const numberBox = document.createElement("span");
    numberBox.className = "answer-number";
    numberBox.textContent = String(number);

    const body = document.createElement("div");
    body.className = "extract-body";
    const title = document.createElement("strong");
    title.textContent = actual ? `인식: ${actual}` : "인식 실패";
    const detail = document.createElement("span");
    detail.textContent = expected ? `정답: ${expected}` : (extracted.reason || result.reason || "정답 확인 필요");
    body.append(title, detail);

    const statusBox = document.createElement("span");
    statusBox.className = "answer-status";
    statusBox.textContent = status === "correct" ? "✓" : status === "wrong" ? "!" : "?";

    row.append(numberBox, body, statusBox);
    el.extractedSheet.append(row);
  }
}

function normalizeStatus(status) {
  const text = String(status || "review").toLowerCase();
  if (text.includes("correct") || text.includes("맞")) return "correct";
  if (text.includes("wrong") || text.includes("틀") || text.includes("오답")) return "wrong";
  return "review";
}

function updateScore(results) {
  const correct = results.filter((item) => normalizeStatus(item.status) === "correct").length;
  const wrong = results.filter((item) => normalizeStatus(item.status) === "wrong").length;
  const review = Math.max(0, state.count - correct - wrong);
  const graded = correct + wrong;
  const score = graded ? Math.round((correct / graded) * 100) : 0;

  el.scoreText.textContent = graded ? `${score}` : "-";
  el.correctText.textContent = String(correct);
  el.wrongText.textContent = String(wrong);
  el.reviewText.textContent = String(review);
}

function renderWrongNotes(results) {
  const items = results.filter((item) => normalizeStatus(item.status) !== "correct");
  el.wrongNotes.innerHTML = "";

  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "오답이 없습니다.";
    el.wrongNotes.append(empty);
    return;
  }

  items.forEach((item) => {
    const status = normalizeStatus(item.status);
    const note = document.createElement("div");
    note.className = "note-item";
    const title = document.createElement("strong");
    title.textContent = `${item.number}번 ${status === "wrong" ? "오답" : "확인 필요"}`;
    const body = document.createElement("span");
    body.textContent = `AI 인식: ${item.actual || "-"} / 정답: ${item.expected || "-"}`;
    note.append(title, body);
    if (item.reason) {
      const reason = document.createElement("em");
      reason.textContent = item.reason;
      note.append(reason);
    }
    el.wrongNotes.append(note);
  });
}

function resetResults() {
  el.scoreText.textContent = "-";
  el.correctText.textContent = "0";
  el.wrongText.textContent = "0";
  el.reviewText.textContent = "0";
  el.wrongNotes.innerHTML = '<p class="muted">AI 채점이 끝나면 오답노트가 여기에 정리됩니다.</p>';
}

function saveSession() {
  const payload = {
    count: state.count,
    strokes: state.strokes,
    fileName: state.fileName,
    answerFileName: state.answerFile?.name || "",
    savedAt: new Date().toISOString()
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  toast("현재 PDF 필기를 저장했습니다.");
}

function loadSession() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    toast("저장된 풀이가 없습니다.");
    return;
  }

  try {
    const payload = JSON.parse(raw);
    state.count = clamp(Number(payload.count || 20), 1, 80);
    state.strokes = Array.isArray(payload.strokes) ? payload.strokes : [];
    el.questionCount.value = String(state.count);
    if (payload.fileName) el.fileName.textContent = `${payload.fileName} (다시 업로드 필요)`;
    if (payload.answerFileName) el.answerFileName.textContent = `${payload.answerFileName} (다시 업로드 필요)`;
    redrawInk();
    renderExtractedSheet([]);
    resetResults();
    toast("저장된 PDF 필기를 불러왔습니다.");
  } catch {
    toast("저장 데이터를 읽을 수 없습니다.");
  }
}

function exportCsv() {
  const rows = [["문항", "AI 인식", "정답", "결과", "판단 이유"]];
  state.results.forEach((item) => {
    rows.push([
      item.number,
      item.actual || "",
      item.expected || "",
      resultLabel(normalizeStatus(item.status)),
      item.reason || ""
    ]);
  });

  const csv = rows
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `pdf-ink-grading-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

async function copyWrongNotes() {
  const text = state.results
    .filter((item) => normalizeStatus(item.status) !== "correct")
    .map((item) => `${item.number}번 ${resultLabel(normalizeStatus(item.status))} | AI 인식: ${item.actual || "-"} | 정답: ${item.expected || "-"}${item.reason ? ` | ${item.reason}` : ""}`)
    .join("\n");

  if (!text) {
    toast("복사할 오답이 없습니다.");
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    toast("오답노트를 복사했습니다.");
  } catch {
    toast("브라우저가 복사를 막았습니다.");
  }
}

function resultLabel(status) {
  if (status === "correct") return "맞음";
  if (status === "wrong") return "틀림";
  return "확인 필요";
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

let toastTimer = null;
function toast(message) {
  clearTimeout(toastTimer);
  el.toast.textContent = message;
  el.toast.classList.add("show");
  toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2400);
}

init();
