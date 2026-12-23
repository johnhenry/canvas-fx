// record({ until: "ended" }), signal, and onProgress (issue #10).
import { test, expect } from "@playwright/test";
import { mount } from "./helpers.mjs";

// A short video made here: half a second of red, then half a second of blue.
const CLIP = `
  window.clip = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const context = canvas.getContext("2d");
    const type = ["video/webm", "video/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type });
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    const started = performance.now();
    while (performance.now() - started < 1000) {
      context.fillStyle = performance.now() - started < 500 ? "#f00" : "#00f";
      context.fillRect(0, 0, 16, 16);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    recorder.stop();
    await stopped;
    return URL.createObjectURL(new Blob(chunks, { type }));
  };
  window.videoHost = async () => {
    const host = document.createElement("pixel-canvas");
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.src = await window.clip();
    host.append(video);
    document.body.append(host);
    await new Promise((resolve) => video.addEventListener("loadeddata", resolve, { once: true }));
    return [host, video];
  };
`;

test.beforeEach(async ({ page }) => {
  await mount(page, "", ["src/global.mjs"]);
  await page.evaluate(CLIP);
  const supported = await page.evaluate(() => typeof MediaRecorder !== "undefined" && ["video/webm", "video/mp4"].some((t) => MediaRecorder.isTypeSupported(t)));
  test.skip(!supported, "no MediaRecorder video type here");
});

test('record({ until: "ended" }) records a video source from its start to its end', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const [host, video] = await window.videoHost();
    video.loop = true; // would never end; it's held off while recording
    await video.play();
    await new Promise((resolve) => setTimeout(resolve, 700)); // well into the blue
    video.pause();
    const progress = [];
    // Note the first color drawn once it plays.
    let first = null;
    video.addEventListener("play", () => (first = [...host.canvas.getContext("2d").getImageData(8, 8, 1, 1).data]), { once: true });
    const blob = await host.record({ until: "ended", onProgress: (p) => progress.push(p) });
    const last = [...host.canvas.getContext("2d").getImageData(8, 8, 1, 1).data];
    return { type: blob.type, size: blob.size, atEnd: video.paused && video.currentTime > video.duration - 0.1, loop: video.loop, first, last, progress };
  });
  expect(result.type).toMatch(/^video\//);
  expect(result.size).toBeGreaterThan(100);
  expect(result.atEnd).toBe(true);
  expect(result.loop).toBe(true);
  expect(result.first[0], "started at the red beginning").toBeGreaterThan(200);
  expect(result.last[2], "finished at the blue end").toBeGreaterThan(200);
  expect(result.progress.length).toBeGreaterThan(1);
  expect(result.progress.at(-1).time).toBeGreaterThan(result.progress[0].time);
});

test("record() keeps drawing where video frame and animation callbacks don't fire, as in a hidden page", async ({ page }) => {
  const draws = await page.evaluate(async () => {
    const [host] = await window.videoHost();
    window.requestAnimationFrame = () => 0;
    HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0;
    let draws = 0;
    host.addEventListener("framechange", () => draws++);
    await host.record({ until: "ended" });
    return draws;
  });
  expect(draws).toBeGreaterThan(10);
});

test("an AbortSignal stops a recording, pausing the video and restoring loop", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const [host, video] = await window.videoHost();
    video.loop = true;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const name = await host.record({ until: "ended", signal: controller.signal }).then(() => "resolved", (error) => error.name);
    const timed = await host.record({ duration: 30, signal: AbortSignal.timeout(100) }).then(() => "resolved", (error) => error.name);
    const before = await host.record({ signal: AbortSignal.abort() }).then(() => "resolved", (error) => error.name);
    return { name, timed, before, paused: video.paused, loop: video.loop };
  });
  expect(result).toEqual({ name: "AbortError", timed: "TimeoutError", before: "AbortError", paused: true, loop: true });
});

test('record({ until: "ended" }) rejects what has no end to reach', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const message = (promise) => promise.then(() => "resolved", (error) => `${error.name}: ${error.message}`);
    const image = document.createElement("pixel-canvas");
    image.append(document.createElement("canvas"));
    const live = document.createElement("pixel-canvas");
    const video = document.createElement("video");
    video.srcObject = document.createElement("canvas").captureStream();
    live.append(video);
    document.body.append(image, live);
    return {
      image: await message(image.record({ until: "ended" })),
      live: await message(live.record({ until: "ended" })),
      other: await message(image.record({ until: "tomorrow" })),
    };
  });
  expect(result.image).toMatch(/^TypeError: .*<video>/);
  expect(result.live).toMatch(/^TypeError: .*live/);
  expect(result.other).toMatch(/^TypeError: .*until/);
});
