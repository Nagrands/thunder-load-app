import { aggregateProgress, paintActivity } from "../features/queue/pulse.js";

test("aggregate progress uses bytes and avoids a misleading percentage when totals are unknown", () => {
  const jobs = [
    { totalBytes: 100, downloadedBytes: 80 },
    { totalBytes: 300, progress: 20 },
  ];
  expect(aggregateProgress(jobs)).toBe(35);
  expect(aggregateProgress([...jobs, { totalBytes: null }])).toBeNull();
  expect(aggregateProgress([])).toBeNull();
});

test("the pinned meter and top tab follow the same activity", () => {
  document.body.innerHTML =
    '<div class="group-menu"><button id="app-tab-download" data-menu="download"></button></div><div id="pulse-progress" hidden><span></span><progress max="100"></progress><strong></strong></div>';
  const job = { title: "A", totalBytes: 100, downloadedBytes: 42 };
  const tab = document.querySelector("button");
  const meter = document.querySelector("progress");
  paintActivity([job], String);
  expect(meter.value).toBe(42);
  expect(tab.style.getPropertyValue("--download-tab-progress")).toBe("0.42");
  paintActivity([job, { title: "B" }], String);
  expect(meter.hasAttribute("value")).toBe(false);
  expect(tab.classList.contains("indeterminate")).toBe(true);
  paintActivity([], String);
  expect(meter.parentElement.hidden).toBe(true);
  expect(tab.classList.contains("indeterminate")).toBe(false);
});
