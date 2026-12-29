const {
  selectYouTubeBackgroundPreview,
  selectYouTubeLivePreview,
} = require("../downloaderBackgroundPreview");

describe("selectYouTubeBackgroundPreview", () => {
  test("selects a moderate playable YouTube mp4/webm source", () => {
    const result = selectYouTubeBackgroundPreview(
      {
        thumbnails: [
          { url: "https://i.ytimg.com/vi/demo/default.jpg", width: 120 },
          { url: "https://i.ytimg.com/vi/demo/maxresdefault.jpg", width: 1280 },
        ],
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.42001E",
            acodec: "mp4a.40.2",
            width: 640,
            height: 360,
            tbr: 900,
          },
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=22",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.64001F",
            acodec: "mp4a.40.2",
            width: 1920,
            height: 1080,
            tbr: 6000,
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );

    expect(result).toEqual({
      src: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
      poster: "https://i.ytimg.com/vi/demo/maxresdefault.jpg",
      mime: "video/mp4",
      container: "mp4",
      width: 640,
      height: 360,
    });
  });

  test("returns null for live YouTube videos", () => {
    const result = selectYouTubeBackgroundPreview(
      {
        is_live: true,
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.42001E",
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );

    expect(result).toBeNull();
  });

  test("returns null for video-less or unsupported YouTube formats", () => {
    const result = selectYouTubeBackgroundPreview(
      {
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=140",
            ext: "m4a",
            protocol: "https",
            vcodec: "none",
            acodec: "mp4a.40.2",
          },
          {
            url: "https://rr1---sn.example.googlevideo.com/api/manifest.m3u8",
            ext: "mp4",
            protocol: "m3u8_native",
            vcodec: "avc1.42001E",
            acodec: "mp4a.40.2",
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );

    expect(result).toBeNull();
  });

  test("accepts youtube googlevideo formats when container is inferred from url mime", () => {
    const result = selectYouTubeBackgroundPreview(
      {
        thumbnail: "https://i.ytimg.com/vi/demo/hqdefault.jpg",
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18&mime=video/mp4",
            protocol: "https",
            width: 640,
            height: 360,
            acodec: "mp4a.40.2",
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );

    expect(result).toEqual({
      src: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18&mime=video/mp4",
      poster: "https://i.ytimg.com/vi/demo/hqdefault.jpg",
      mime: "video/mp4",
      container: "mp4",
      width: 640,
      height: 360,
    });
  });

  test("returns null for non-YouTube URLs", () => {
    const result = selectYouTubeBackgroundPreview(
      {
        formats: [
          {
            url: "https://cdn.example.com/video.mp4",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.42001E",
            width: 854,
            height: 480,
          },
        ],
      },
      "https://vimeo.com/123",
    );

    expect(result).toBeNull();
  });

  test("selects a moderate playable YouTube audio-video live preview source", () => {
    const result = selectYouTubeLivePreview(
      {
        thumbnails: [
          { url: "https://i.ytimg.com/vi/demo/default.jpg", width: 120 },
          { url: "https://i.ytimg.com/vi/demo/maxresdefault.jpg", width: 1280 },
        ],
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=137",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.640028",
            acodec: "mp4a.40.2",
            width: 1920,
            height: 1080,
            tbr: 4500,
            abr: 128,
          },
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.42001E",
            acodec: "mp4a.40.2",
            width: 640,
            height: 360,
            tbr: 900,
            abr: 96,
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );

    expect(result).toMatchObject({
      qualities: [
        { height: 360, fps: null },
        { height: 1080, fps: null },
      ],
      src: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
      poster: "https://i.ytimg.com/vi/demo/maxresdefault.jpg",
      mime: "video/mp4",
      container: "mp4",
      width: 640,
      height: 360,
    });
  });

  test("returns null for live, audio-less, manifest-based, or non-YouTube live preview candidates", () => {
    const live = selectYouTubeLivePreview(
      {
        is_live: true,
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.42001E",
            acodec: "mp4a.40.2",
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );
    const audioLess = selectYouTubeLivePreview(
      {
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=135",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.4d401e",
            acodec: "none",
            width: 854,
            height: 480,
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );
    const manifest = selectYouTubeLivePreview(
      {
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/api/manifest.m3u8",
            ext: "mp4",
            protocol: "m3u8_native",
            vcodec: "avc1.42001E",
            acodec: "mp4a.40.2",
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );
    const nonYoutube = selectYouTubeLivePreview(
      {
        formats: [
          {
            url: "https://cdn.example.com/video.mp4",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.42001E",
            acodec: "mp4a.40.2",
          },
        ],
      },
      "https://vimeo.com/123",
    );

    expect(live).toBeNull();
    expect(audioLess).toBeNull();
    expect(manifest).toBeNull();
    expect(nonYoutube).toBeNull();
  });

  test("pairs direct video-only and audio-only formats for live preview", () => {
    const result = selectYouTubeLivePreview(
      {
        thumbnails: [
          { url: "https://i.ytimg.com/vi/demo/maxresdefault.jpg", width: 1280 },
        ],
        formats: [
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=137",
            ext: "mp4",
            protocol: "https",
            vcodec: "avc1.640028",
            acodec: "none",
            width: 1920,
            height: 1080,
            vbr: 3500,
          },
          {
            url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=140",
            ext: "m4a",
            protocol: "https",
            vcodec: "none",
            acodec: "mp4a.40.2",
            abr: 128,
          },
        ],
      },
      "https://www.youtube.com/watch?v=demo",
    );

    expect(result).toEqual(
      expect.objectContaining({
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=137",
        mime: "video/mp4",
        audioSrc:
          "https://rr1---sn.example.googlevideo.com/videoplayback?itag=140",
        audioMime: "audio/mp4",
      }),
    );
  });

  test("keeps background and live preview selection independent", () => {
    const info = {
      thumbnails: [
        { url: "https://i.ytimg.com/vi/demo/maxresdefault.jpg", width: 1280 },
      ],
      formats: [
        {
          url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
          ext: "mp4",
          protocol: "https",
          vcodec: "avc1.42001E",
          acodec: "none",
          width: 640,
          height: 360,
          tbr: 900,
        },
        {
          url: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=22",
          ext: "mp4",
          protocol: "https",
          vcodec: "avc1.64001F",
          acodec: "mp4a.40.2",
          width: 1280,
          height: 720,
          tbr: 2500,
          abr: 128,
        },
      ],
    };

    const backgroundPreview = selectYouTubeBackgroundPreview(
      info,
      "https://www.youtube.com/watch?v=demo",
    );
    const livePreview = selectYouTubeLivePreview(
      info,
      "https://www.youtube.com/watch?v=demo",
    );

    expect(backgroundPreview).toEqual(
      expect.objectContaining({
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=18",
      }),
    );
    expect(livePreview).toEqual(
      expect.objectContaining({
        src: "https://rr1---sn.example.googlevideo.com/videoplayback?itag=22",
      }),
    );
  });
});

test("lists combined and paired qualities, grouping duplicate codecs at the same FPS", () => {
  const stream = {
    url: "https://cdn.example/video",
    ext: "mp4",
    height: 1080,
    fps: 30,
    vcodec: "avc1",
    acodec: "none",
  };
  const result = selectYouTubeLivePreview(
    {
      formats: [
        { ...stream, acodec: "aac", height: 360 },
        stream,
        { ...stream, ext: "webm", vcodec: "vp9" },
        { ...stream, fps: 59.94 },
        { ...stream, fps: 120, protocol: "m3u8" },
        {
          ext: "m4a",
          acodec: "aac",
          vcodec: "none",
          url: "https://cdn.example/audio",
        },
      ],
    },
    "https://youtu.be/test",
  );
  expect(result.height).toBe(360);
  expect(result.qualities).toHaveLength(3);
  expect(result.qualities.filter((q) => q.audioSrc)).toMatchObject([
    { height: 1080, fps: 30 },
    { height: 1080, fps: 60 },
  ]);
});
