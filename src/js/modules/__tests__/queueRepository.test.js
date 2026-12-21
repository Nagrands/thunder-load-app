import {
  createQueueRepository,
  STORAGE_KEYS,
} from "../features/queue/repository.js";

const createStorage = () => {
  const values = new Map();
  return {
    getItem: jest.fn((key) => values.get(key) ?? null),
    removeItem: jest.fn((key) => values.delete(key)),
    setItem: jest.fn((key, value) => values.set(key, value)),
    values,
  };
};

describe("queue repository", () => {
  test("hydrates legacy arrays, deduplicates and keeps durable metadata", () => {
    const storage = createStorage();
    storage.values.set(STORAGE_KEYS.paused, "1");
    storage.values.set(
      STORAGE_KEYS.pending,
      JSON.stringify([
        { url: "https://example.com/a", quality: "Source", thumbnail: "a.jpg" },
        { url: "https://example.com/a", quality: "Source" },
      ]),
    );
    const repository = createQueueRepository({
      storage,
      validateJob: (job) => Boolean(job.url),
      getSignature: (job) => `${job.url}:${job.quality}`,
    });

    expect(repository.hydrate()).toMatchObject({
      paused: true,
      jobs: [{ status: "paused", thumbnail: "a.jpg" }],
    });
  });

  test("ignores corrupted storage and excludes runtime telemetry", () => {
    const storage = createStorage();
    storage.values.set(STORAGE_KEYS.pending, "{");
    const repository = createQueueRepository({
      storage,
      validateJob: () => true,
      getSignature: (job) => job.signature,
    });
    expect(repository.hydrate().jobs).toEqual([]);

    repository.persist({
      jobs: [
        {
          url: "https://example.com/a",
          quality: "Source",
          signature: "a",
          status: "pending",
          downloadedBytes: 10,
          speedBytesPerSec: 5,
        },
      ],
    });
    expect(
      JSON.parse(storage.values.get(STORAGE_KEYS.pending))[0],
    ).not.toHaveProperty("downloadedBytes");
  });
});

test("an interrupted job survives restart once and waits for manual retry alongside legacy jobs", () => {
  const storage = createStorage();
  const repository = createQueueRepository({ storage });
  const running = {
    jobId: "job-1",
    url: "https://example.com/a",
    quality: { videoFormatId: "137" },
    status: "running",
  };
  storage.values.set(
    STORAGE_KEYS.pending,
    JSON.stringify([{ url: "https://example.com/b", quality: "Source" }]),
  );
  storage.values.set(
    STORAGE_KEYS.failed,
    JSON.stringify([{ url: "https://example.com/c", quality: "Source" }]),
  );
  const legacy = repository.hydrate();
  repository.persist({ jobs: [...legacy.jobs, running], paused: true });
  // Simulate a stale pending copy left by an interrupted storage update.
  storage.values.set(
    STORAGE_KEYS.pending,
    JSON.stringify([...legacy.jobs.slice(0, 1), running]),
  );
  const restored = createQueueRepository({ storage }).hydrate();
  expect(restored.jobs).toMatchObject([
    { status: "paused", url: "https://example.com/b" },
    { ...running, status: "failed", retryable: true, errorCode: "INTERRUPTED" },
    { status: "failed", url: "https://example.com/c" },
  ]);
  repository.persist(restored);
  expect(repository.hydrate().jobs).toHaveLength(3);
});
