// Type-checked (never run) by `npm test`: global.mjs is the only import, so
// its own declaration has to exist and bring in the elements' types.
import * as everything from "@johnhenry/canvas-fx/global.mjs";

const canvas = document.querySelector("pixel-canvas");
if (canvas) canvas.effects = "mosaic(4)";
void everything;
void import("@johnhenry/canvas-fx/global.mjs");
