import { parseFeed, sanitizeContent } from "./rss.js";

const params = new URLSearchParams(window.location.search);
const requestedFeed = params.get("feed") || "https://posts.ccsyue.com/rss";
const requestedSize = Number.parseInt(params.get("size") || "1", 10);
const state = {
  feedUrl: requestedFeed,
  feed: { title: "", description: "", items: [] },
  page: 1,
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
  refresh: document.querySelector("#refresh-feed"),
  toggleTitles: document.querySelector("#toggle-titles"),
};

function totalPages() {
  return Math.max(1, Math.ceil(state.feed.items.length / state.pageSize));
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

  if (item.enclosure?.url) {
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
  elements.pageNumber.textContent = `${state.page} / ${pages}`;
  elements.previous.disabled = state.isLoading || state.page <= 1;
  elements.next.disabled = state.isLoading || state.page >= pages;
  elements.refresh.disabled = state.isLoading;
  elements.refresh.textContent = state.isLoading ? "Loading…" : "Refresh";
  elements.toggleTitles.setAttribute("aria-pressed", String(!state.hideTitle));
  elements.toggleTitles.textContent = state.hideTitle ? "Show titles" : "Hide titles";

  const start = (state.page - 1) * state.pageSize;
  elements.articles.replaceChildren(
    ...state.feed.items
      .slice(start, start + state.pageSize)
      .map((item) => renderArticle(item)),
  );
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

elements.previous.addEventListener("click", () => {
  state.page = Math.max(1, state.page - 1);
  render();
});
elements.next.addEventListener("click", () => {
  state.page = Math.min(totalPages(), state.page + 1);
  render();
});
elements.refresh.addEventListener("click", refresh);
elements.toggleTitles.addEventListener("click", () => {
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
