const fs = require("fs");
const path = require("path");

describe("domElements", () => {
  test("validates the generated app DOM without missing element errors", () => {
    const indexPath = path.resolve(__dirname, "../../../index.html");
    const html = fs.readFileSync(indexPath, "utf8");
    const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1];
    expect(body).toBeTruthy();
    document.body.innerHTML = body;
    jest.resetModules();

    const {
      validateDomElements,
      default: elements,
    } = require("../domElements");
    const consoleError = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});

    expect(elements.openFolderButton).toBe(
      document.querySelector('[data-ui="download-destination"]'),
    );
    expect(validateDomElements()).toBe(true);
    expect(consoleError).not.toHaveBeenCalled();

    consoleError.mockRestore();
  });
});
