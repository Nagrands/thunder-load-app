describe("holidaySnowfall", () => {
  let originalAnimate;
  let animateMock;
  let snowfall;
  let randomSpy;
  let originalInnerWidth;
  let originalInnerHeight;
  let originalHidden;

  beforeEach(() => {
    jest.resetModules();
    document.documentElement.removeAttribute("data-holiday-theme");
    document.documentElement.classList.remove("low-effects");
    document.body.classList.remove("low-effects");
    document.querySelector(".holiday-snowfall")?.remove();

    originalAnimate = HTMLElement.prototype.animate;
    originalInnerWidth = window.innerWidth;
    originalInnerHeight = window.innerHeight;
    originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
    animateMock = jest.fn(() => ({
      cancel: jest.fn(),
      updatePlaybackRate: jest.fn(),
      pause: jest.fn(),
      play: jest.fn(),
      playbackRate: 1,
    }));
    HTMLElement.prototype.animate = animateMock;
    snowfall = require("../holidaySnowfall.js");
  });

  afterEach(() => {
    snowfall.stopHolidaySnowfall();
    if (originalAnimate) HTMLElement.prototype.animate = originalAnimate;
    else delete HTMLElement.prototype.animate;
    window.innerWidth = originalInnerWidth;
    window.innerHeight = originalInnerHeight;
    if (originalHidden) {
      Object.defineProperty(document, "hidden", originalHidden);
    } else {
      delete document.hidden;
    }
    randomSpy?.mockRestore();
    randomSpy = null;
    jest.useRealTimers();
  });

  test("renders snowflake glyphs when the seasonal theme is active", () => {
    document.documentElement.setAttribute("data-holiday-theme", "active");

    snowfall.syncHolidaySnowfall();

    const flakes = document.querySelectorAll(".holiday-snowfall__flake");
    expect(flakes.length).toBeGreaterThan(0);
    expect(
      [...flakes].every((flake) => ["❄", "❅", "❆"].includes(flake.textContent)),
    ).toBe(true);
    expect(animateMock).toHaveBeenCalledTimes(flakes.length);
  });

  test("varies the flake speed in slower and faster waves", () => {
    jest.useFakeTimers();
    randomSpy = jest.spyOn(Math, "random").mockReturnValue(0.5);
    document.documentElement.setAttribute("data-holiday-theme", "active");

    snowfall.syncHolidaySnowfall();
    const flakeAnimation = animateMock.mock.results[0].value;
    const firstSpeed = flakeAnimation.updatePlaybackRate.mock.calls[0][0];

    randomSpy.mockReturnValue(0.2);
    jest.advanceTimersByTime(6750);

    const slowerSpeed = flakeAnimation.updatePlaybackRate.mock.calls[1][0];
    expect(slowerSpeed).toBeLessThan(firstSpeed);
  });

  test("adapts the number of flakes to the viewport and caps it", () => {
    document.documentElement.setAttribute("data-holiday-theme", "active");
    snowfall.syncHolidaySnowfall();
    const compactCount = document.querySelectorAll(
      ".holiday-snowfall__flake",
    ).length;

    snowfall.stopHolidaySnowfall();
    window.innerWidth = 1920;
    window.innerHeight = 1080;
    document.documentElement.setAttribute("data-holiday-theme", "active");
    snowfall.syncHolidaySnowfall();
    const largeCount = document.querySelectorAll(
      ".holiday-snowfall__flake",
    ).length;

    expect(compactCount).toBeGreaterThanOrEqual(12);
    expect(largeCount).toBeGreaterThan(compactCount);
    expect(largeCount).toBeLessThanOrEqual(24);
  });

  test("pauses flakes while the app is hidden and resumes them when visible", () => {
    jest.useFakeTimers();
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.documentElement.setAttribute("data-holiday-theme", "active");
    snowfall.syncHolidaySnowfall();

    const animations = animateMock.mock.results.map((result) => result.value);
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(animations[0].pause).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new Event("visibilitychange"));

    expect(animations[0].play).toHaveBeenCalledTimes(1);
    expect(animations[0].updatePlaybackRate).toHaveBeenCalledTimes(2);
  });

  test("removes snowfall while low effects is enabled", () => {
    document.documentElement.setAttribute("data-holiday-theme", "active");
    snowfall.syncHolidaySnowfall();
    expect(document.querySelector(".holiday-snowfall")).not.toBeNull();

    document.body.classList.add("low-effects");
    snowfall.syncHolidaySnowfall();

    expect(document.querySelector(".holiday-snowfall")).toBeNull();
  });
});
