import { recognizeEditorDraft, type RecognitionInput } from "./map-auto-recognition/editor";
import type { NameDrawer } from "./map-auto-recognition/row-names";

/** Faces close to what plans are usually set in; a missing one falls back.
 * Plans print names heavy. Arial Black covers letters, but no common system
 * face is that heavy in Chinese, so those names get their strokes thickened. */
const SANS = "Arial, Helvetica, 'Microsoft JhengHei', 'PingFang TC', 'Noto Sans TC', sans-serif";
const LETTERS = [{ font: `400 80px ${SANS}` }, { font: `700 80px ${SANS}` }, { font: `900 80px 'Arial Black', ${SANS}` }];
const CHINESE = [{ font: `400 80px ${SANS}` }, { font: `700 80px ${SANS}` }, { font: `700 80px ${SANS}`, thicken: 8 }];

const drawName: NameDrawer = (name) => {
  const width = 90 * name.length + 60, height = 130;
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) return [];
  return (/^[\x20-\x7e]*$/.test(name) ? LETTERS : CHINESE).map(({ font, thicken }: { font: string; thicken?: number }) => {
    context.clearRect(0, 0, width, height);
    context.font = font;
    context.fillText(name, 25, 100);
    if (thicken) { context.lineWidth = thicken; context.lineJoin = "round"; context.strokeText(name, 25, 100); }
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, data: Uint8Array.from({ length: width * height }, (_, i) => data[i * 4 + 3]) };
  });
};

self.onmessage = (event: MessageEvent<RecognitionInput>) => {
  try {
    self.postMessage({ report: recognizeEditorDraft(event.data, typeof OffscreenCanvas === "undefined" ? undefined : drawName) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "辨識失敗，請重新選取範圍。" });
  }
};
