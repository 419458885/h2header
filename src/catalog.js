const CONFIG_URL = new URL("../config.json", import.meta.url);
const STORAGE_KEYS = {
  reader: "reader",
  cdn: "cdn",
  hub: "hub",
  place: "place",
  size: "size",
  typeList: "typeList",
  keyWords: "keyWords",
};

const elements = {
  typeList: document.querySelector("#type-list"),
  place: document.querySelector("#place"),
  reader: document.querySelector("#reader"),
  size: document.querySelector("#size"),
  cdn: document.querySelector("#cdn"),
  hub: document.querySelector("#hub"),
  keyWords: document.querySelector("#keywords"),
  openFirst: document.querySelector("#open-first"),
  error: document.querySelector("#config-error"),
  status: document.querySelector("#catalog-status"),
  results: document.querySelector("#results"),
};

function readStorage(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn(`Unable to save ${key} in local storage.`, error);
  }
}

function isHttpUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function setOptions(select, options, placeholder) {
  const fragment = document.createDocumentFragment();
  const emptyOption = document.createElement("option");
  emptyOption.value = "";
  emptyOption.textContent = placeholder;
  fragment.append(emptyOption);
  for (const option of options) {
    const element = document.createElement("option");
    element.value = option.url;
    element.textContent = option.title;
    fragment.append(element);
  }
  select.replaceChildren(fragment);
}

const state = {
  books: [],
  defaultHub: {},
  selectClassData: [
    { id: "no", title: "编号" },
    { id: "name", title: "名称" },
    { id: "keyno", title: "种类" },
    { id: "links", title: "链接" },
  ],
  selectReaderData: [],
  selectCdnData: [],
  selectHubData: [],
};

function getSelectedFields() {
  return Array.from(elements.typeList.selectedOptions, (option) => option.value);
}

function findMatches() {
  const query = elements.keyWords.value.trim().toLocaleLowerCase();
  const fields = getSelectedFields();
  const place = elements.place.value;
  if (fields.length === 0) return [];

  return state.books.flatMap((book) => {
    if (place && book.no?.split("-")[0] !== place) return [];

    const matchingField = fields.find((field) => {
      const value = book[field];
      const searchable = Array.isArray(value)
        ? value.map((item) => JSON.stringify(item)).join(" ")
        : String(value ?? "");
      return searchable.toLocaleLowerCase().includes(query);
    });
    if (!matchingField) return [];

    return [
      {
        ...book,
        way:
          state.selectClassData.find(({ id }) => id === matchingField)?.title ||
          matchingField,
      },
    ];
  });
}

function selectedHubType() {
  const option = state.selectHubData.find(({ url }) => url === elements.hub.value);
  return option?.title.split("-")[0] || "";
}

function toSourceUrl(book) {
  return isHttpUrl(book.isbn) ? book.isbn : "";
}

function toLink(link) {
  const template =
    selectedHubType() === link.type
      ? elements.hub.value
      : state.defaultHub[link.type] || "";
  const candidate = template.replace("$(route)", link.route || "");
  return isHttpUrl(candidate) ? candidate : "";
}

function readerLink(link, throughCdn = false) {
  const feedUrl = toLink(link);
  const sourceUrl = throughCdn ? cdnLink(feedUrl) : feedUrl;
  const base = (elements.reader.value || state.defaultHub.rssReader || "").replace(
    "$(size)",
    encodeURIComponent(elements.size.value || "1"),
  );
  return sourceUrl && isHttpUrl(base) ? `${base}${encodeURIComponent(sourceUrl)}` : "";
}

function cdnLink(url) {
  if (!url) return "";
  const base = elements.cdn.value;
  const candidate = base ? `${base}${url}` : url;
  return isHttpUrl(candidate) ? candidate : "";
}

function appendLink(parent, label, url) {
  if (!url) {
    const text = document.createElement("span");
    text.className = "muted";
    text.textContent = label;
    parent.append(text);
    return;
  }
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.textContent = label;
  parent.append(anchor);
}

function renderResults() {
  const matches = findMatches();
  elements.results.replaceChildren();

  for (const item of matches) {
    const row = document.createElement("tr");
    const field = document.createElement("td");
    field.className = "desktop-only";
    field.textContent = item.way;
    row.append(field);

    for (const value of [item.no, item.keyno]) {
      const cell = document.createElement("td");
      cell.className = "desktop-only";
      cell.textContent = value || "";
      row.append(cell);
    }

    const nameCell = document.createElement("td");
    appendLink(nameCell, item.name || "", toSourceUrl(item));
    if (elements.cdn.value) {
      nameCell.append(document.createTextNode(" "));
      appendLink(nameCell, "(D)", cdnLink(toSourceUrl(item)));
    }
    row.append(nameCell);

    const linksCell = document.createElement("td");
    for (const link of item.links || []) {
      appendLink(linksCell, link.name || link.type || "Feed", toLink(link));
      linksCell.append(document.createTextNode(" "));
      if (link.type !== "html") {
        appendLink(linksCell, "(R)", readerLink(link));
        linksCell.append(document.createTextNode(" "));
      }
      if (elements.cdn.value) {
        appendLink(linksCell, "(D)", cdnLink(toLink(link)));
        linksCell.append(document.createTextNode(" "));
        if (link.type !== "html") {
          appendLink(linksCell, "(RD)", readerLink(link, true));
          linksCell.append(document.createTextNode(" "));
        }
      }
      linksCell.append(document.createElement("br"));
    }
    row.append(linksCell);
    elements.results.append(row);
  }

  elements.status.hidden = state.books.length === 0 || matches.length > 0;
  elements.status.textContent =
    state.books.length > 0 && matches.length === 0
      ? "没有匹配的订阅。"
      : "正在加载订阅目录…";
  elements.openFirst.disabled = matches.length === 0;
}

function persistFilters() {
  writeStorage(STORAGE_KEYS.reader, elements.reader.value);
  writeStorage(STORAGE_KEYS.cdn, elements.cdn.value);
  writeStorage(STORAGE_KEYS.hub, elements.hub.value);
  writeStorage(STORAGE_KEYS.place, elements.place.value);
  writeStorage(STORAGE_KEYS.size, elements.size.value);
  writeStorage(STORAGE_KEYS.typeList, JSON.stringify(getSelectedFields()));
  writeStorage(STORAGE_KEYS.keyWords, elements.keyWords.value);
}

async function loadConfig() {
  try {
    const response = await fetch(CONFIG_URL);
    if (!response.ok) {
      throw new Error(`Configuration request failed (${response.status}).`);
    }
    const config = await response.json();
    if (!Array.isArray(config.books) || !config.defaultHub) {
      throw new Error("Configuration is missing books or defaultHub.");
    }

    state.books = config.books;
    state.defaultHub = config.defaultHub;
    state.selectReaderData = config.selectReaderData || [];
    state.selectCdnData = config.selectCdnData || [];
    state.selectHubData = config.selectHubData || [];
    setOptions(elements.reader, state.selectReaderData, "默认阅读器");
    setOptions(elements.cdn, state.selectCdnData, "不使用 CDN");
    setOptions(elements.hub, state.selectHubData, "默认服务");

    let fields;
    try {
      fields = JSON.parse(readStorage(STORAGE_KEYS.typeList, '["no"]'));
    } catch {
      fields = ["no"];
    }
    for (const option of elements.typeList.options) {
      option.selected = Array.isArray(fields) && fields.includes(option.value);
    }
    elements.reader.value = readStorage(STORAGE_KEYS.reader, "");
    elements.cdn.value = readStorage(STORAGE_KEYS.cdn, "");
    elements.hub.value = readStorage(STORAGE_KEYS.hub, "");
    elements.place.value = readStorage(STORAGE_KEYS.place, "");
    elements.size.value = readStorage(STORAGE_KEYS.size, "1");
    elements.keyWords.value = readStorage(STORAGE_KEYS.keyWords, "");
    renderResults();
  } catch (error) {
    elements.error.textContent = error.message;
    elements.error.hidden = false;
    elements.status.hidden = true;
  }
}

for (const name of ["change", "input"]) {
  document.querySelector(".filters").addEventListener(name, (event) => {
    if (event.target === elements.keyWords || event.target.matches("select")) {
      persistFilters();
      renderResults();
    }
  });
}

elements.openFirst.addEventListener("click", () => {
  const item = findMatches()[0];
  const url = item && toSourceUrl(item);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
});
elements.keyWords.addEventListener("keyup", (event) => {
  if (event.key === "Enter") elements.openFirst.click();
});

loadConfig();
