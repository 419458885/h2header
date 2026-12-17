import { parseFeed, sanitizeContent } from "./rss.js";

const params = new URLSearchParams(window.location.search);
const requestedFeed = params.get("feed") || "https://posts.ccsyue.com/rss";
const requestedSize = Number.parseInt(params.get("size") || "1", 10);
const state = {
  feedUrl: requestedFeed,
  feed: { title: "", description: "", items: [] },
  page: 1,
  otherPage: 0,
  pageSize: Number.isInteger(requestedSize)
    ? Math.min(Math.max(requestedSize, 1), 50)
    : 1,
  isLoading: false,
  error: "",
  hideTitle: false,
  requestController: null,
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
};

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

function renderArticle(item) {
  const article = document.createElement("article");
  article.className = "article";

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

  if (item.safeContent) {
    const content = document.createElement("div");
    content.className = "article-content";
    content.innerHTML = item.safeContent;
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
  elements.title.hidden = state.hideTitle;
  elements.description.textContent = state.feed.description;
  elements.description.hidden = !state.feed.description;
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
  if (elements.previous) {
    elements.previous.disabled = state.isLoading || state.page <= 1;
  }
  if (elements.next) {
    elements.next.disabled = state.isLoading || state.page >= pages;
  }
  if (elements.offsetPrevious) {
    elements.offsetPrevious.disabled =
      state.isLoading || state.page + state.otherPage <= 1;
  }
  if (elements.offsetNext) {
    elements.offsetNext.disabled =
      state.isLoading || state.page + state.otherPage >= pages;
  }
  if (elements.date) {
    elements.date.textContent = new Date().toLocaleString("zh-CN", {
      hour12: false,
    }).replaceAll("/", "-");
  }
  if (elements.toggleTitles) {
    elements.toggleTitles.setAttribute("aria-pressed", String(!state.hideTitle));
    elements.toggleTitles.textContent = state.hideTitle ? "H" : "B";
  }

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
  const visibleItems = state.feed.items.slice(
    startPage * state.pageSize,
    endPage * state.pageSize,
  );
  const firstItem = visibleItems[0];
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
    ...visibleItems.map((item) => renderArticle(item)),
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
  render();
}

function changePageOffset(delta) {
  const nextOffset = state.otherPage + delta;
  const offsetPage = state.page + nextOffset;
  if (offsetPage >= 1 && offsetPage <= totalPages()) {
    state.otherPage = nextOffset;
    render();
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
    parsed.items = parsed.items.map((item) => ({
      ...item,
      safeContent: sanitizeContent(item.content, item.link || url.href),
    }));
    state.feed = parsed;
    state.page = Math.min(state.page, totalPages());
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
});
bindControl(elements.next, "#page-next", "click", () => {
  changePage(1);
});
bindControl(elements.offsetPrevious, "#offset-previous", "click", () => {
  changePageOffset(-1);
});
bindControl(elements.offsetNext, "#offset-next", "click", () => {
  changePageOffset(1);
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
});
window.addEventListener("pagehide", () => state.requestController?.abort(), {
  once: true,
});

state.hideTitle = readTitlePreference();
render();
refresh();
