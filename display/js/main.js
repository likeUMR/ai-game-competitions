(() => {
  "use strict";

  const manifest = globalThis.REPORT_ARCHIVE;
  const types = {
    daily: {
      label: "赛事日报",
      heading: "选择报告日期",
      path: key => `./output/${key}/wechat.html`
    },
    weekly: {
      label: "赛事周报",
      heading: "选择报告周",
      path: key => `./output/weekly/${key}/weekly.html`
    }
  };
  const weekdayNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());

  function isDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function readPeriods(type) {
    const entries = manifest?.[type];
    if (!Array.isArray(entries)) return [];

    const periods = new Map();
    for (const entry of entries) {
      if (type === "daily") {
        if (isDate(entry)) periods.set(entry, {key: entry});
      } else if (typeof entry?.key === "string" && /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(entry.key)
                 && isDate(entry.start) && isDate(entry.end) && entry.start <= entry.end) {
        periods.set(entry.key, entry);
      }
    }
    return Array.from(periods.values()).sort((left, right) => right.key.localeCompare(left.key));
  }

  const archive = {daily: readPeriods("daily"), weekly: readPeriods("weekly")};
  const sidebar = document.getElementById("app-sidebar");
  const toggle = document.getElementById("sidebar-toggle");
  const tabs = document.querySelectorAll("#tab-container .tab-btn");
  const dateContainer = document.getElementById("date-container");
  const dateHeading = document.getElementById("date-heading");
  const dateList = document.getElementById("date-list");
  const buttonTemplate = document.getElementById("date-button-template");
  const frame = document.getElementById("report-frame");
  const empty = document.getElementById("viewer-empty");
  const status = document.getElementById("report-status");
  let currentType;
  let selectedButton;

  function reportNumber(text) {
    const number = document.createElement("strong");
    number.className = "report-number";
    number.textContent = text;
    return number;
  }

  function dateButton(type, period) {
    const button = buttonTemplate.content.firstElementChild.cloneNode(true);
    button.dataset.date = period.key;
    const label = button.querySelector(".date-display-text");
    label.append(reportNumber(period.key));
    if (type === "daily") {
      const weekday = new Date(`${period.key}T00:00:00Z`).getUTCDay();
      label.append(" ", reportNumber(weekdayNames[weekday]));
      if (period.key === today) label.append("（今天）");
    } else {
      if (period.start <= today && today <= period.end) label.append(" ", reportNumber("本周"));
      const range = document.createElement("span");
      range.className = "date-range";
      range.append(reportNumber(period.start), " 至 ", reportNumber(period.end));
      label.append(range);
    }
    button.addEventListener("click", () => selectReport(type, period, button));
    return button;
  }

  function setPressed(button, pressed) {
    button.classList.toggle("active", pressed);
    button.setAttribute("aria-pressed", String(pressed));
  }

  function selectReport(type, period, button) {
    if (selectedButton === button) return;
    if (selectedButton) setPressed(selectedButton, false);
    selectedButton = button;
    setPressed(button, true);
    const title = `${types[type].label} · ${period.key}`;
    frame.title = title;
    frame.src = types[type].path(period.key);
    empty.hidden = true;
    frame.hidden = false;
    status.textContent = `正在阅读${title}`;
  }

  function showEmpty(type) {
    frame.hidden = true;
    frame.removeAttribute("src");
    frame.title = "智游镜赛事报告正文";
    const hasIndex = Array.isArray(manifest?.daily) || Array.isArray(manifest?.weekly);
    const title = hasIndex ? `暂无已发布的${types[type].label}` : "赛事归档索引尚未就绪";
    document.getElementById("empty-title").textContent = title;
    document.getElementById("empty-desc").textContent = hasIndex
      ? "报告发布后，可在这里按期查阅。"
      : "请确认首页与发布的归档文件保存在一起。";
    empty.hidden = false;
    status.textContent = title;
  }

  function selectType(type) {
    if (currentType === type) return;
    currentType = type;
    selectedButton = null;
    for (const tab of tabs) setPressed(tab, tab.dataset.type === type);
    dateHeading.textContent = types[type].heading;
    const periods = archive[type];
    const fragment = document.createDocumentFragment();
    for (const period of periods) fragment.append(dateButton(type, period));
    dateList.replaceChildren(fragment);
    dateList.scrollTop = 0;
    dateList.scrollLeft = 0;
    dateContainer.hidden = !periods.length;
    if (periods.length) selectReport(type, periods[0], dateList.firstElementChild);
    else showEmpty(type);
  }

  toggle.addEventListener("click", () => {
    const collapsed = sidebar.classList.toggle("is-collapsed");
    sidebar.classList.toggle("is-open", !collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", collapsed ? "展开侧边栏" : "收起侧边栏");
  });

  for (const tab of tabs) tab.addEventListener("click", () => selectType(tab.dataset.type));
  selectType(archive.daily.length || !archive.weekly.length ? "daily" : "weekly");
})();
