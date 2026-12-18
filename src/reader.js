import { parseFeed, sanitizeContent } from "./rss.js";

const params = new URLSearchParams(window.location.search);
const requestedFeed = params.get("feed") || "https://posts.ccsyue.com/rss";
const requestedSize = Number.parseInt(params.get("size") || "1", 10);
const state = {
  feedUrl: requestedFeed,
  feed: { title: "", description: "", items: [] },
  page: 1,
  otherPage: 0,
  reverseItems: false,
  pageSize: Number.isInteger(requestedSize)
    ? Math.min(Math.max(requestedSize, 1), 50)
    : 1,
  isLoading: false,
  error: "",
  hideTitle: false,
  requestController: null,
  compressedImages: new Map(),
  attemptedImages: new Set(),
  unsupportedImages: new Set(),
  compressionBusy: false,
  compressionActivated: false,
};

const elements = {
  title: document.querySelector("#feed-title"),
  description: document.querySelector("#feed-description"),
  error: document.querySelector("#feed-error"),
  status: document.querySelector("#feed-status"),
  articles: document.querySelector("#articles"),
  pageNumber: document.querySelector("#page-number"),
  previous: document.querySelector("#page-previous"),
  next: document.querySelector("#page-next"),
  toggleTitles: document.querySelector("#toggle-titles"),
  offsetPrevious: document.querySelector("#offset-previous"),
  offsetNext: document.querySelector("#offset-next"),
  otherPage: document.querySelector("#other-page"),
  date: document.querySelector("#toolbar-date"),
  compressImage: document.querySelector("#compress-image"),
};

const THEMES = [
  { id: "light", label: "L" },
  { id: "dark", label: "D" },
  { id: "sepia", label: "S" },
  { id: "green", label: "G" },
];
const toggleTheme = document.querySelector("#toggle-theme");

function applyTheme(id) {
  const theme = THEMES.find((t) => t.id === id) || THEMES[0];
  document.documentElement.dataset.theme = theme.id;
  if (toggleTheme) toggleTheme.textContent = theme.label; // 按钮字母随主题变化
}

toggleTheme?.addEventListener("click", () => {
  const cur = THEMES.findIndex((t) => t.id === document.documentElement.dataset.theme);
  const next = THEMES[(cur + 1) % THEMES.length];
  applyTheme(next.id);
  try {
    localStorage.setItem("rssreader:theme", next.id);
  } catch {}
});

applyTheme(localStorage.getItem("rssreader:theme") || "light");

const MAX_WIDTH_FIRST_PASS = 1200; // 第 1 轮直接限制最大宽度（像素）
const JPEG_QUALITY_START = 0.6;
const JPEG_QUALITY_MIN = 0.25;
const SCALE_PER_EXTRA_PASS = 0.75;
const MIN_DIMENSION = 320;
const CONCURRENCY = 4; // 同时压缩的图片数

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// 仅更新按钮禁用状态，不重建 #articles DOM，避免重新请求原图链接
function updateControlsDisabled() {
  const pages = totalPages();
  const locked = state.isLoading || state.compressionBusy;
  if (elements.previous) elements.previous.disabled = locked || state.page <= 1;
  if (elements.next) elements.next.disabled = locked || state.page >= pages;
  if (elements.offsetPrevious) {
    elements.offsetPrevious.disabled = locked || state.page + state.otherPage <= 1;
  }
  if (elements.offsetNext) {
    elements.offsetNext.disabled = locked || state.page + state.otherPage >= pages;
  }
  if (elements.compressImage) {
    elements.compressImage.disabled = state.compressionBusy;
    elements.compressImage.classList.toggle(
      "is-compression-active",
      state.compressionActivated,
    );
  }
}

function totalPages() {
  return Math.max(1, Math.ceil(state.feed.items.length / state.pageSize));
}

function formatCounter(value, width) {
  return String(value).padStart(width, "0");
}

function bindControl(element, selector, eventName, handler) {
  if (!element) {
    console.warn(`Reader control ${selector} is missing; its action is unavailable.`);
    return;
  }
  element.addEventListener(eventName, handler);
}

function readTitlePreference() {
  try {
    return localStorage.getItem(`rssreader:title:${state.feedUrl}`) === "hidden";
  } catch {
    return false;
  }
}

function getLastViewedStorageKey() {
  return `rssreader:last-item:${state.feedUrl}`;
}

function getVisibleEntries() {
  const pages = totalPages();
  const startPage =
    state.page - 1 +
    (state.page - state.otherPage >= 1 && state.otherPage < 0
      ? state.otherPage
      : 0);
  const endPage =
    state.page +
    (state.page + state.otherPage <= pages && state.otherPage > 0
      ? state.otherPage
      : 0);
  const startIndex = startPage * state.pageSize;
  const endIndex = endPage * state.pageSize;

  return state.feed.items
    .slice(startIndex, endIndex)
    .map((item, index) => ({ item, itemIndex: startIndex + index }));
}

function findNewestVisibleItem() {
  const entries = getVisibleEntries();
  if (entries.length === 0) return null;

  let best = entries[0];
  let bestTime = Date.parse(best.item.published || "");

  for (let i = 1; i < entries.length; i++) {
    const candidate = entries[i];
    const candidateTime = Date.parse(candidate.item.published || "");

    if (
      Number.isFinite(candidateTime) &&
      (!Number.isFinite(bestTime) || candidateTime > bestTime)
    ) {
      best = candidate;
      bestTime = candidateTime;
    } else if (
      !Number.isFinite(candidateTime) &&
      !Number.isFinite(bestTime) &&
      candidate.itemIndex < best.itemIndex
    ) {
      best = candidate;
    }
  }

  return best.item;
}

function saveLastViewedItem() {
  const newest = findNewestVisibleItem();
  if (!newest) return;

  try {
    localStorage.setItem(
      getLastViewedStorageKey(),
      JSON.stringify({
        id: newest.id || "",
        link: newest.link || "",
        title: newest.title || "",
        published: newest.published || "",
      }),
    );
  } catch (error) {
    console.warn("Unable to save the last viewed item.", error);
  }
}

function readLastViewedItem() {
  try {
    const raw = localStorage.getItem(getLastViewedStorageKey());
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function locateLastViewedPage() {
  const pages = totalPages();
  if (state.feed.items.length === 0) {
    state.page = 1;
    return;
  }

  const saved = readLastViewedItem();
  if (!saved) {
    state.page = Math.min(state.page, pages);
    return;
  }

  let matchIndex = -1;
  if (saved.id) {
    matchIndex = state.feed.items.findIndex((item) => item.id === saved.id);
  }
  if (matchIndex === -1 && saved.link) {
    matchIndex = state.feed.items.findIndex((item) => item.link === saved.link);
  }
  if (matchIndex === -1 && saved.title) {
    matchIndex = state.feed.items.findIndex(
      (item) =>
        item.title === saved.title &&
        (!saved.published || item.published === saved.published),
    );
  }

  state.otherPage = 0;
  state.reverseItems = false;

  if (matchIndex >= 0) {
    state.page = Math.floor(matchIndex / state.pageSize) + 1;
  } else {
    state.page = pages;
  }
}

function renderArticle(item, itemIndex) {
  const article = document.createElement("article");
  article.className = "article";
  article.dataset.itemKey = item.id;
  article.classList.toggle("hide-links", state.hideTitle);

  if (!state.hideTitle) {
    const heading = document.createElement("h2");
    if (item.link) {
      const link = document.createElement("a");
      link.href = item.link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = item.title;
      heading.append(link);
    } else {
      heading.textContent = item.title;
    }
    article.append(heading);
  }

  if (!state.hideTitle && item.enclosure?.url) {
    const isImageEnclosure =
      item.enclosure.type?.toLowerCase().startsWith("image/") ||
      /\.(png|jpe?g|webp|gif|avif|bmp)(\?|#|$)/i.test(item.enclosure.url);

    if (isImageEnclosure) {
      const figure = document.createElement("figure");
      const img = document.createElement("img");
      const key = `${itemIndex}:enclosure`;
      img.src = item.enclosure.url;
      img.alt = item.title || "";
      img.loading = "eager";
      img.referrerPolicy = "no-referrer";
      img.dataset.compressionKey = key;

      const compressed = state.compressedImages.get(key);
      if (compressed) {
        img.src = compressed.url;
        img.dataset.compressionState = "done";
      } else if (state.unsupportedImages.has(key)) {
        img.dataset.compressionState = "unsupported";
      } else if (state.attemptedImages.has(key)) {
        img.dataset.compressionState = "failed";
      }

      figure.append(img);
      article.append(figure);
    } else {
      const enclosure = document.createElement("p");
      const link = document.createElement("a");
      link.href = item.enclosure.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = item.enclosure.type
        ? `Attachment (${item.enclosure.type})`
        : "Attachment";
      enclosure.append(link);
      article.append(enclosure);
    }
  }

  if (item.safeContent) {
    const content = document.createElement("div");
    content.className = "article-content";
    content.innerHTML = item.safeContent;
    if (state.hideTitle) {
      for (const link of content.querySelectorAll("a")) {
        link.replaceWith(...link.childNodes);
      }
    }
    for (const [imageIndex, image] of content.querySelectorAll("img").entries()) {
      const key = `${itemIndex}:${imageIndex}`;
      image.dataset.compressionKey = key;
      const compressed = state.compressedImages.get(key);
      if (compressed) {
        image.src = compressed.url;
        image.dataset.compressionState = "done";
      } else if (state.unsupportedImages.has(key)) {
        image.dataset.compressionState = "unsupported";
      } else if (state.attemptedImages.has(key)) {
        image.dataset.compressionState = "failed";
      }
    }
    article.append(content);
  }

  const footer = document.createElement("footer");
  footer.className = "article-meta";
  if (item.author) {
    const author = document.createElement("span");
    author.textContent = item.author;
    footer.append(author);
    if (item.published) footer.append(document.createTextNode(" · "));
  }
  if (item.published) {
    const time = document.createElement("time");
    time.dateTime = item.published;
    time.textContent = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(item.published));
    footer.append(time);
  }
  article.append(footer);
  return article;
}

function render() {
  const pages = totalPages();
  elements.title.textContent = state.feed.title || "RSS Reader";
  elements.title.hidden = false;
  elements.description.textContent = state.feed.description;
  elements.description.hidden = state.hideTitle || !state.feed.description;
  elements.error.textContent = state.error;
  elements.error.hidden = !state.error;
  elements.status.hidden = state.isLoading || Boolean(state.error);
  elements.status.textContent = state.isLoading
    ? "Loading feed…"
    : state.feed.items.length === 0
      ? "This feed has no items."
      : "";
  const counterWidth = String(state.feed.items.length || 10).length;
  if (elements.pageNumber) {
    elements.pageNumber.textContent =
      `${formatCounter(state.page, counterWidth)}/${formatCounter(pages, counterWidth)}`;
  }
  if (elements.otherPage) {
    elements.otherPage.textContent = formatCounter(state.otherPage, counterWidth);
  }
  updateControlsDisabled();
  if (elements.date) {
    elements.date.textContent = new Date().toLocaleString("zh-CN", {
      hour12: false,
    }).replaceAll("/", "-");
  }
  if (elements.toggleTitles) {
    elements.toggleTitles.setAttribute("aria-pressed", String(!state.hideTitle));
    elements.toggleTitles.textContent = state.hideTitle ? "H" : "B";
  }

  const visibleEntries = getVisibleEntries();
  if (state.reverseItems) {
    visibleEntries.reverse();
  }

  const firstItem = visibleEntries[0]?.item;
  const timestamp = firstItem?.published
    ? new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(firstItem.published))
    : "";
  document.title = firstItem
    ? `${firstItem.title}${timestamp ? ` · ${timestamp}` : ""}`
    : state.feed.title || "RSS Reader";

  elements.articles.replaceChildren(
    ...visibleEntries.map(({ item, itemIndex }) =>
      renderArticle(item, itemIndex),
    ),
  );
}

function changePage(delta) {
  const offset = delta >= 0 ? Math.max(state.otherPage, 0) : Math.min(state.otherPage, 0);
  const nextPage = state.page + delta + offset;
  if (nextPage < 1 || nextPage > totalPages()) {
    state.page = 1;
  } else {
    state.page = nextPage;
  }
  state.otherPage = 0;
  state.reverseItems = false;
  render();
}

function changePageOffset(delta) {
  const nextOffset = state.otherPage + delta;
  const offsetPage = state.page + nextOffset;
  if (offsetPage >= 1 && offsetPage <= totalPages()) {
    state.otherPage = nextOffset;
    state.reverseItems = true;
    render();
  }
}

function canvasToBlob(canvas, quality = JPEG_QUALITY_START) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("浏览器无法生成压缩图片。"))),
      "image/jpeg",
      quality,
    );
  });
}

async function compressImage(image, previousRecord = null) {
  let source;
  let sourceWidth;
  let sourceHeight;
  let originalSize = 0;
  let pass;
  let bitmap = null;

  if (previousRecord?.blob) {
    bitmap = await createImageBitmap(previousRecord.blob);
    source = bitmap;
    sourceWidth = bitmap.width;
    sourceHeight = bitmap.height;
    originalSize = previousRecord.originalSize;
    pass = previousRecord.pass + 1;
  } else {
    const imageUrl = image.currentSrc || image.src;
    const response = await fetch(imageUrl, { mode: "cors", credentials: "omit" });
    if (!response.ok) throw new Error(`图片请求失败 (${response.status})。`);
    const blob = await response.blob();
    if (blob.type === "image/gif" || blob.type === "image/svg+xml") {
      const err = new Error("跳过 GIF/SVG");
      err.unsupported = true;
      throw err;
    }
    if (!blob.type.startsWith("image/")) {
      const err = new Error(`该地址返回的内容不是可压缩的图片 (${blob.type || "unknown"})。`);
      err.unsupported = true;
      throw err;
    }
    bitmap = await createImageBitmap(blob);
    source = bitmap;
    sourceWidth = bitmap.width;
    sourceHeight = bitmap.height;
    originalSize = blob.size;
    pass = 1;
  }

  let targetWidth = sourceWidth;
  let targetHeight = sourceHeight;

  if (pass === 1 && targetWidth > MAX_WIDTH_FIRST_PASS) {
    const ratio = MAX_WIDTH_FIRST_PASS / targetWidth;
    targetWidth = Math.round(targetWidth * ratio);
    targetHeight = Math.round(targetHeight * ratio);
  } else if (pass > 1) {
    const maxSide = Math.max(targetWidth, targetHeight);
    if (maxSide > MIN_DIMENSION) {
      const ratio = Math.max(SCALE_PER_EXTRA_PASS, MIN_DIMENSION / maxSide);
      targetWidth = Math.max(1, Math.round(targetWidth * ratio));
      targetHeight = Math.max(1, Math.round(targetHeight * ratio));
    }
  }

  const quality = Math.max(JPEG_QUALITY_MIN, JPEG_QUALITY_START - (pass - 1) * 0.1);
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");

  try {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(source, 0, 0, targetWidth, targetHeight);

    const compressed = await canvasToBlob(canvas, quality);
    return {
      blob: compressed,
      size: compressed.size,
      originalSize,
      pass,
      width: targetWidth,
      height: targetHeight,
    };
  } finally {
    bitmap?.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function runWithConcurrency(items, limit, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}

async function compressLoadedImages() {
  if (state.compressionBusy) {
    console.warn("[Compress] 上一轮压缩仍在进行中，已忽略本次点击。");
    return;
  }

  state.compressionActivated = true;
  const allImgs = Array.from(elements.articles.querySelectorAll("img"));
  const images = allImgs.filter(
    (image) =>
      image.src &&
      image.complete &&
      image.naturalWidth > 0 &&
      image.dataset.compressionState !== "processing" &&
      image.dataset.compressionState !== "unsupported",
  );

  console.group(`[Compress] 开始扫描本页图片（共 ${allImgs.length} 张，可压缩 ${images.length} 张）`);
  allImgs.forEach((img, idx) => {
    console.log(`  [${idx + 1}/${allImgs.length}]`, {
      key: img.dataset.compressionKey,
      complete: img.complete,
      naturalSize: `${img.naturalWidth}x${img.naturalHeight}`,
      state: img.dataset.compressionState || "idle",
      src: (img.currentSrc || img.src || "").slice(0, 120),
    });
  });

  if (images.length === 0) {
    console.warn("[Compress] 没有符合条件的图片可压缩。");
    console.groupEnd();
    alert("本页没有可压缩的图片（详见 Console 日志）。");
    return;
  }

  state.compressionBusy = true;
  updateControlsDisabled();

  let successCount = 0;
  let failedCount = 0;

  try {
    await runWithConcurrency(images, CONCURRENCY, async (image, i) => {
      const imageKey = image.dataset.compressionKey;
      const previousRecord = state.compressedImages.get(imageKey) || null;
      const label = `[Compress] (${i + 1}/${images.length}) key=${imageKey}`;

      state.attemptedImages.add(imageKey);
      image.dataset.compressionState = "processing";
      console.log(
        `${label} 开始处理（${previousRecord ? `第 ${previousRecord.pass + 1} 轮内存累计` : "第 1 轮 fetch"}）...`,
      );

      const startTime = performance.now();
      try {
        const result = await compressImage(image, previousRecord);
        const oldUrl = previousRecord?.url;
        const objectUrl = URL.createObjectURL(result.blob);
        state.compressedImages.set(imageKey, {
          url: objectUrl,
          blob: result.blob,
          size: result.size,
          originalSize: result.originalSize,
          pass: result.pass,
        });
        image.src = objectUrl;
        image.dataset.compressionState = "done";
        if (oldUrl && oldUrl !== objectUrl) {
          URL.revokeObjectURL(oldUrl);
        }
        successCount += 1;
        const elapsed = Math.round(performance.now() - startTime);
        console.log(
          `${label} 完成 ✅ | 轮次: ${result.pass} | 尺寸: ${result.width}x${result.height} | ${formatBytes(result.originalSize)} → ${formatBytes(result.size)} | 耗时: ${elapsed}ms`,
        );
      } catch (error) {
        if (error?.unsupported) {
          state.unsupportedImages.add(imageKey);
          image.dataset.compressionState = "unsupported";
        } else {
          image.dataset.compressionState = "failed";
        }
        failedCount += 1;
        console.error(`${label} 失败 ❌:`, error);
      }
    });

    let totalCurrentSize = 0;
    let totalOriginalSize = 0;
    let maxPass = 0;
    for (const image of allImgs) {
      const record = state.compressedImages.get(image.dataset.compressionKey);
      if (record) {
        totalCurrentSize += record.size;
        totalOriginalSize += record.originalSize;
        maxPass = Math.max(maxPass, record.pass);
      }
    }

    const savedPercent =
      totalOriginalSize > 0
        ? Math.round(((totalOriginalSize - totalCurrentSize) / totalOriginalSize) * 100)
        : 0;

    console.log(
      `[Compress] 汇总：成功 ${successCount} 张，失败/跳过 ${failedCount} 张，总大小 ${formatBytes(totalOriginalSize)} → ${formatBytes(totalCurrentSize)}（减少 ${savedPercent}%）`,
    );

    alert(
      [
        `已完成第 ${maxPass} 轮压缩`,
        `本页图片总大小：${formatBytes(totalCurrentSize)}`,
        totalOriginalSize > 0
          ? `原始大小：${formatBytes(totalOriginalSize)}（已减少 ${savedPercent}%）`
          : "",
        `成功：${successCount} 张${failedCount ? `，跳过/失败：${failedCount} 张` : ""}`,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  } catch (fatalError) {
    console.error("[Compress] 压缩流程发生未预期异常:", fatalError);
    alert(`压缩出错：${fatalError?.message || fatalError}`);
  } finally {
    state.compressionBusy = false;
    updateControlsDisabled();
    console.log("[Compress] 已解除日期按钮禁用状态。");
    console.groupEnd();
  }
}

async function refresh() {
  state.requestController?.abort();
  const controller = new AbortController();
  state.requestController = controller;
  state.isLoading = true;
  state.error = "";
  render();

  let url;
  try {
    url = new URL(state.feedUrl);
  } catch {
    state.error = "Feed URL must be a valid absolute URL.";
    state.isLoading = false;
    state.requestController = null;
    render();
    return;
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    state.error = "Feed URL must use HTTP or HTTPS.";
    state.isLoading = false;
    state.requestController = null;
    render();
    return;
  }

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Feed request failed (${response.status} ${response.statusText}).`);
    }

    const parsed = parseFeed(await response.text(), url.href);
    for (const { url: compressedUrl } of state.compressedImages.values()) {
      URL.revokeObjectURL(compressedUrl);
    }
    state.compressedImages.clear();
    state.attemptedImages.clear();
    state.unsupportedImages.clear();
    parsed.items = parsed.items.map((item) => ({
      ...item,
      safeContent: sanitizeContent(item.content, item.link || url.href),
    }));
    state.feed = parsed;
    locateLastViewedPage();
  } catch (error) {
    if (error.name !== "AbortError") {
      state.error =
        error instanceof TypeError
          ? "Could not load this feed. The feed server may block cross-origin requests (CORS)."
          : error.message;
    }
  } finally {
    if (state.requestController === controller) {
      state.isLoading = false;
      state.requestController = null;
      render();
    }
  }
}

bindControl(elements.previous, "#page-previous", "click", () => {
  changePage(-1);
  saveLastViewedItem();
});
bindControl(elements.next, "#page-next", "click", () => {
  changePage(1);
  saveLastViewedItem();
});
bindControl(elements.offsetPrevious, "#offset-previous", "click", () => {
  changePageOffset(-1);
  saveLastViewedItem();
});
bindControl(elements.offsetNext, "#offset-next", "click", () => {
  changePageOffset(1);
  saveLastViewedItem();
});
bindControl(elements.toggleTitles, "#toggle-titles", "click", () => {
  state.hideTitle = !state.hideTitle;
  try {
    localStorage.setItem(
      `rssreader:title:${state.feedUrl}`,
      state.hideTitle ? "hidden" : "visible",
    );
  } catch (error) {
    console.warn("Unable to save the title preference.", error);
  }
  render();
  saveLastViewedItem();
});
bindControl(elements.compressImage, "#compress-image", "click", () => {
  saveLastViewedItem();
  compressLoadedImages();
});
window.addEventListener("pagehide", () => state.requestController?.abort(), {
  once: true,
});
window.addEventListener(
  "pagehide",
  () => {
    for (const { url } of state.compressedImages.values()) {
      URL.revokeObjectURL(url);
    }
  },
  { once: true },
);

state.hideTitle = readTitlePreference();
render();
refresh();
