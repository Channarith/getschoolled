import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
function readWeb(rel) {
  return readFileSync(join(webRoot, rel), "utf8");
}

test("Sala's split brain stays wired and animates while she talks", () => {
  const brain = readWeb("app/components/SalaSynapseBrain.tsx");
  assert.match(brain, /data-sala-brain/);
  assert.match(brain, /data-speaking/);
  assert.match(brain, /brain-logic-create\.jpg/);
  assert.match(brain, /#22d3ee/);
  assert.match(brain, /#e879f9/);
  assert.match(brain, /subscribeSalaSpeaking/);

  const css = readWeb("app/globals.css");
  assert.match(css, /@keyframes salaSynapse/);
  assert.match(css, /@keyframes salaSynapseGlow/);
  assert.match(css, /\.sala-synapse-brain\[data-speaking="1"\]/);

  const tts = readWeb("app/lib/tts.ts");
  assert.match(tts, /export function subscribeSalaSpeaking/);
  assert.match(tts, /setSalaSpeaking\(true\)/);
  assert.match(tts, /setSalaSpeaking\(false\)/);

  for (const rel of [
    "app/components/AiPresenter.tsx",
    "app/components/OnTheGoAvatar.tsx",
    "app/live-room/[roomId]/page.tsx",
  ]) {
    assert.match(readWeb(rel), /SalaSynapseBrain/, rel);
  }

});
