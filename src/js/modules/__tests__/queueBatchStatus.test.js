import { renderBatchStatus } from "../features/queue/batchStatus.js";
import { paintActivity } from "../features/queue/pulse.js";

const batch = {
  id: "one",
  total: 35,
  added: 33,
  checking: 0,
  waiting: 0,
  errors: [
    { id: "a", title: "A" },
    { id: "b", title: "B" },
  ],
};
beforeEach(() => {
  document.body.innerHTML =
    '<div id="queue-batches"></div><button id="pulse-queue"><div id="pulse-progress"><span></span><progress></progress><strong></strong></div></button>';
});
test("groups batches and preserves the expanded batch across updates", () => {
  const panel = document.querySelector("#queue-batches");
  const send = jest.fn();
  const another = { ...batch, id: "two" };
  renderBatchStatus([batch, another], send);
  expect(panel.firstChild.textContent).toContain("66");
  expect(panel.firstChild.textContent).toContain("⚠ 4");
  expect(panel.firstChild.textContent).not.toContain(": 0");
  panel.querySelector("button").click();
  panel.querySelectorAll("[aria-expanded]")[2].click();
  renderBatchStatus([another], send);
  expect(panel.querySelector("button").getAttribute("aria-expanded")).toBe(
    "true",
  );
  const row = panel.lastChild.lastChild;
  row.querySelector("button").click();
  expect(send).toHaveBeenCalledWith({
    type: "batch-retry",
    batchId: "two",
    rowId: "b",
  });
  row.lastChild.click();
  const menu = document.querySelector('[data-ui="queue-overflow"]');
  menu.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  expect(document.activeElement).toBe(row.lastChild);
  row.lastChild.click();
  document.querySelector('[data-action="force"]').click();
  expect(send).toHaveBeenLastCalledWith({
    type: "batch-force",
    batchId: "two",
    rowId: "b",
  });
  renderBatchStatus([], send);
  expect(panel.childElementCount).toBe(0);
});
test("shows stage, combined byte progress, then hides the meter", () => {
  const meter = document.querySelector("#pulse-progress");
  paintActivity([{ stage: "prepare" }], String);
  expect(meter.lastChild.textContent).toBeTruthy();
  expect(meter.querySelector("progress").hasAttribute("value")).toBe(false);
  paintActivity(
    [
      { totalBytes: 100, progress: 100 },
      { totalBytes: 300, progress: 0 },
    ],
    String,
  );
  expect(meter.lastChild.textContent).toBe("25%");
  paintActivity([], String);
  expect(meter.hidden).toBe(true);
});
