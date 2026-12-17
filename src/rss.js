const DANGEROUS_ELEMENTS = new Set([
  "base",
  "button",
  "embed",
  "form",
  "iframe",
  "input",
  "link",
  "math",
  "meta",
  "object",
  "option",
  "script",
  "select",
  "style",
  "svg",
  "textarea",
]);

function localName(node) {
  return (node.localName || node.nodeName.split(":").pop()).toLowerCase();
}

function childrenNamed(parent, name) {
  const wanted = name.toLowerCase();
  return Array.from(parent.children || []).filter(
    (child) =>
      localName(child) === wanted ||
      child.nodeName.toLowerCase() === wanted,
  );
}

function firstChild(parent, ...names) {
  for (const name of names) {
    const child = childrenNamed(parent, name)[0];
    if (child) return child;
  }
  return null;
}

function textOf(parent, ...names) {
  return firstChild(parent, ...names)?.textContent?.trim() || "";
}

function markupOf(node) {
  if (!node) return "";
  if (Array.from(node.childNodes).some((child) => child.nodeType === 4)) {
    return node.textContent || "";
  }
  if (Array.from(node.children || []).length > 0) return node.innerHTML;
  return node.textContent || "";
}

function resolveHttpUrl(value, baseUrl) {
  if (!value) return "";
  try {
    const url = new URL(value.trim(), baseUrl);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : "";
  } catch {
    return "";
  }
}

function parseDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function atomLink(parent, baseUrl) {
  const links = childrenNamed(parent, "link");
  const link =
    links.find((node) => !node.getAttribute("rel") || node.getAttribute("rel") === "alternate") ||
    links[0];
  return resolveHttpUrl(link?.getAttribute("href") || link?.textContent, baseUrl);
}

function rssItem(node, baseUrl) {
  const encoded = firstChild(node, "content:encoded", "encoded");
  const description = firstChild(node, "description");
  const guid = firstChild(node, "guid");
  const guidIsPermalink = guid?.getAttribute("isPermaLink") !== "false";
  const link =
    resolveHttpUrl(textOf(node, "link"), baseUrl) ||
    (guidIsPermalink ? resolveHttpUrl(guid?.textContent, baseUrl) : "");
  const enclosure = firstChild(node, "enclosure");

  return {
    id: textOf(node, "guid") || link || textOf(node, "title"),
    title: textOf(node, "title") || "Untitled",
    link,
    content: markupOf(encoded || description),
    published: parseDate(textOf(node, "pubDate", "dc:date", "date")),
    author: textOf(node, "author", "dc:creator", "creator"),
    enclosure: enclosure
      ? {
          url: resolveHttpUrl(enclosure.getAttribute("url"), baseUrl),
          type: enclosure.getAttribute("type") || "",
          length: enclosure.getAttribute("length") || "",
        }
      : null,
  };
}

function atomItem(node, baseUrl) {
  const content = firstChild(node, "content");
  const summary = firstChild(node, "summary");
  const author = firstChild(node, "author");
  const enclosure = childrenNamed(node, "link").find(
    (link) => link.getAttribute("rel") === "enclosure",
  );

  return {
    id: textOf(node, "id") || atomLink(node, baseUrl) || textOf(node, "title"),
    title: textOf(node, "title") || "Untitled",
    link: atomLink(node, baseUrl),
    content: markupOf(content) || markupOf(summary),
    published: parseDate(textOf(node, "published", "updated")),
    author: textOf(author || node, "name"),
    enclosure: enclosure
      ? {
          url: resolveHttpUrl(enclosure.getAttribute("href"), baseUrl),
          type: enclosure.getAttribute("type") || "",
          length: enclosure.getAttribute("length") || "",
        }
      : null,
  };
}

function parseRssDocument(xml, feedUrl) {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (
    document.documentElement.localName === "parsererror" ||
    document.getElementsByTagName("parsererror").length > 0
  ) {
    throw new Error("The feed contains malformed XML.");
  }

  const root = document.documentElement;
  const rootName = localName(root);
  if (rootName === "feed") {
    return {
      title: textOf(root, "title") || "Untitled feed",
      link: atomLink(root, feedUrl) || feedUrl,
      description: textOf(root, "subtitle"),
      items: childrenNamed(root, "entry").map((entry) => atomItem(entry, feedUrl)),
    };
  }

  if (rootName !== "rss" && rootName !== "rdf") {
    throw new Error("Unsupported feed format. Expected RSS 2.0, RSS 1.0, or Atom 1.0.");
  }

  const channel = firstChild(root, "channel") || root;
  const itemNodes = childrenNamed(root, "item");
  const items = (itemNodes.length ? itemNodes : childrenNamed(channel, "item")).map(
    (item) => rssItem(item, feedUrl),
  );

  return {
    title: textOf(channel, "title") || "Untitled feed",
    link: resolveHttpUrl(textOf(channel, "link"), feedUrl) || feedUrl,
    description: textOf(channel, "description"),
    items,
  };
}

export function parseFeed(xml, feedUrl) {
  let baseUrl;
  try {
    baseUrl = new URL(feedUrl);
  } catch {
    throw new Error("Feed URL must be a valid absolute URL.");
  }
  if (!["http:", "https:"].includes(baseUrl.protocol)) {
    throw new Error("Feed URL must use HTTP or HTTPS.");
  }
  return parseRssDocument(xml, baseUrl.href);
}

function safeContentUrl(value, baseUrl, allowMailto = false) {
  try {
    const url = new URL(value, baseUrl);
    if (url.protocol === "http:" || url.protocol === "https:") return url.href;
    if (allowMailto && url.protocol === "mailto:") return url.href;
  } catch {
    return "";
  }
  return "";
}

export function sanitizeContent(html, baseUrl) {
  const template = document.createElement("template");
  template.innerHTML = html || "";

  const elements = Array.from(template.content.querySelectorAll("*"));
  for (const element of elements) {
    if (DANGEROUS_ELEMENTS.has(element.localName.toLowerCase())) {
      element.remove();
      continue;
    }

    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || name === "style" || name === "srcset") {
        element.removeAttribute(attribute.name);
      }
    }

    if (element.hasAttribute("href")) {
      const href = safeContentUrl(
        element.getAttribute("href"),
        baseUrl,
        element.localName.toLowerCase() === "a",
      );
      if (href) {
        element.setAttribute("href", href);
      } else {
        element.removeAttribute("href");
      }
    }

    for (const attribute of ["src", "poster"]) {
      if (element.hasAttribute(attribute)) {
        const url = safeContentUrl(element.getAttribute(attribute), baseUrl);
        if (url) element.setAttribute(attribute, url);
        else element.removeAttribute(attribute);
      }
    }

    if (element.localName.toLowerCase() === "a" && element.hasAttribute("href")) {
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noopener noreferrer");
    }
    if (element.localName.toLowerCase() === "img") {
      if (!element.hasAttribute("src")) {
        element.remove();
        continue;
      }
      element.setAttribute("crossorigin", "anonymous");
      element.setAttribute("loading", "eager");
      element.setAttribute("referrerpolicy", "no-referrer");
    }
  }

  return template.innerHTML;
}
