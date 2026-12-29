import fs from "fs";
import path from "path";

describe("main view header template", () => {
  test("keeps the redesigned URL shell and existing downloader contracts", () => {
    const templatePath = path.resolve(
      process.cwd(),
      "templates/partials/main-view/header.njk",
    );
    const template = fs.readFileSync(templatePath, "utf8");
    const inputStart = template.indexOf('class="url-input-main"');
    const rowStart = template.indexOf('<div class="url-input-service-row">');
    const dropZoneStart = template.indexOf('class="url-drop-zone"');
    const destinationStart = template.indexOf('class="download-destination"');
    const cardStart = template.indexOf('id="preview-card"');
    const urlShellStart = template.indexOf('class="url-entry-shell"');

    expect(inputStart).toBeGreaterThan(-1);
    expect(rowStart).toBeGreaterThan(-1);
    expect(rowStart).toBeGreaterThan(inputStart);
    expect(dropZoneStart).toBeGreaterThan(rowStart);
    expect(template).toContain('id="downloader-profile"');
    expect(template).toContain('id="downloader-profile-subtitles"');
    expect(template).not.toContain("data-preset=");
    expect(template).toContain('id="downloader-advanced-formats"');
    expect(destinationStart).toBeGreaterThan(urlShellStart);
    expect(cardStart).toBeGreaterThan(-1);
    expect(cardStart).toBeLessThan(urlShellStart);

    const redesignedShellHtml = template.slice(urlShellStart);

    expect(redesignedShellHtml).toContain('id="url-helper-text"');
    expect(redesignedShellHtml).toContain('id="open-batch-review"');
    expect(redesignedShellHtml).toContain('id="download-destination-path"');
    expect(redesignedShellHtml).toContain('class="url-input-secondary"');
    expect(redesignedShellHtml).toContain('data-ui="download-destination"');
    expect(redesignedShellHtml).not.toContain('id="downloads-open-folder"');
    expect(redesignedShellHtml).toContain('id="select-folder"');
    expect(redesignedShellHtml).toContain('id="open-batch-review"');
    expect(redesignedShellHtml).toContain('data-i18n-aria="batchReview.open"');
    expect(redesignedShellHtml).not.toContain("downloader-view-mode");
    expect(redesignedShellHtml).toContain('for="url"');
    expect(redesignedShellHtml).toContain('data-i18n="input.url.drop.title"');
    expect(redesignedShellHtml).toContain('data-i18n="input.url.drop.hint"');
    expect(redesignedShellHtml).not.toContain('class="url-input-shortcuts"');
    expect(template).toContain('id="downloader-video-quality"');
    expect(template).toContain('id="downloader-audio-quality"');
    expect(template).toContain('id="downloader-subtitle-quality"');
    expect(template).toContain('id="downloader-advanced-formats"');
    expect(template.indexOf('id="download-button"')).toBeLessThan(
      template.indexOf('id="enqueue-button"'),
    );
    expect(template).not.toContain('popovertarget="quick-appearance"');
    expect(template).toContain('id="enqueue-button"');
    expect(template).toContain('class="downloader-selection-card__footer"');
    expect(template).toContain("downloader-quality-field__icon--video");
    expect(template).toContain("downloader-quality-field__icon--audio");
    expect(template).toContain("downloader-quality-field__icon--subs");
    const footerStart = template.indexOf(
      'class="downloader-selection-card__footer"',
    );
    const footerEnd = template.indexOf(
      '      <div class="preview-card__controls">',
      footerStart,
    );
    const footerHtml = template.slice(footerStart, footerEnd);
    expect(footerStart).toBeGreaterThan(
      template.indexOf('id="downloader-output-summary"'),
    );
    expect(footerEnd).toBeGreaterThan(footerStart);
    expect(footerHtml).toContain('id="downloader-advanced-formats"');
    expect(redesignedShellHtml).toContain('id="enqueue-button"');
    expect(redesignedShellHtml).toContain('id="download-button"');
    expect(template.slice(destinationStart, dropZoneStart)).toContain(
      'id="open-last-video"',
    );
    expect(template).not.toContain('id="open-folder"');

    const generatedHtml = fs.readFileSync(
      path.resolve(process.cwd(), "src/index.html"),
      "utf8",
    );
    expect(generatedHtml.indexOf('id="preview-card"')).toBeLessThan(
      generatedHtml.indexOf('class="url-entry-shell"'),
    );
    expect(generatedHtml).toContain('class="url-input-secondary"');
    expect(generatedHtml.match(/id="open-last-video"/g)).toHaveLength(1);

    const queueTemplate = fs.readFileSync(
      path.resolve(process.cwd(), "templates/partials/main-view/queue.njk"),
      "utf8",
    );
    expect(queueTemplate).not.toContain('id="open-last-video"');
    expect(queueTemplate).toContain('id="download-cancel"');
    expect(queueTemplate).toContain('data-i18n="actions.cancelDownload.short"');
    expect(queueTemplate).toContain('id="download-cancel-count"');
    expect(queueTemplate).not.toContain('id="open-folder"');
    expect(template).not.toContain('id="downloads-open-folder"');

    const batchTemplate = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "templates/partials/main-view/batch-review.njk",
      ),
      "utf8",
    );
    expect(template).toContain("partials/main-view/batch-review.njk");
    expect(batchTemplate).toContain('id="batch-review-panel"');
    expect(batchTemplate).toContain('data-action="batch-review-download"');
  });
});
