import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); } catch (error) {
      if (specifier.startsWith(".") && !/\.\w+$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw error;
    }
  },
});

const {
  initialDriveEar,
  pickWakeAcknowledgement,
  stepDriveEar,
  wakeAcknowledgementLocales,
  wakeAcknowledgements,
} = await import("../../app/lib/driveWake.ts");

test("each voice language has a dozen distinct acknowledgements", () => {
  const english = wakeAcknowledgements("en");
  assert.ok(english.length >= 12);
  assert.equal(new Set(english).size, english.length);
  assert.match(english[0], /heard you call my name/i);
  assert.match(english.join("\n"), /Did you need something answered/);
  assert.match(english.join("\n"), /Do you have a question/);
  for (const locale of wakeAcknowledgementLocales()) {
    const lines = wakeAcknowledgements(locale);
    assert.ok(lines.length >= 12, locale);
    assert.equal(new Set(lines).size, lines.length, locale);
    if (locale !== "en") assert.notDeepEqual(lines, english, locale);
  }
});

test("acknowledgement choice is random, not a rotating counter", () => {
  const lines = wakeAcknowledgements("en");
  assert.equal(pickWakeAcknowledgement("en", () => 0), lines[0]);
  assert.equal(pickWakeAcknowledgement("en", () => 0), lines[0]);
  assert.equal(pickWakeAcknowledgement("en", () => 0.999), lines[lines.length - 1]);
  const seen = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    seen.add(pickWakeAcknowledgement("en", () => (i + 0.01) / lines.length));
  }
  assert.ok(seen.size >= 12);
  assert.notEqual(pickWakeAcknowledgement("en", () => 0, lines[0]), lines[0]);
});

test("profile voice language picks the spoken lines", () => {
  assert.equal(wakeAcknowledgements("en-GB")[0], wakeAcknowledgements("en")[0]);
  assert.notEqual(wakeAcknowledgements("es")[0], wakeAcknowledgements("en")[0]);
  assert.notEqual(wakeAcknowledgements("zh-HK")[0], wakeAcknowledgements("zh")[0]);
  assert.equal(wakeAcknowledgements("tl")[0], wakeAcknowledgements("en")[0]);
  assert.equal(wakeAcknowledgements("km")[0].includes("ឈ្មោះ"), true);
});

test("saying Sala stops the timeline, speaks one ack, then resumes the same point", () => {
  const picks = [];
  const pick = () => {
    const line = `ack-${picks.length}`;
    picks.push(line);
    return line;
  };
  let state = initialDriveEar();
  const lesson = "Friction turns motion into heat.";
  const ignored = stepDriveEar(state, { type: "heard", text: "the radio is loud", narration: lesson }, pick);
  assert.equal(ignored.effects.length, 0);
  assert.equal(ignored.state.phase, "lesson");

  const barge = stepDriveEar(state, { type: "heard", text: "hey Sala", narration: lesson }, pick);
  assert.deepEqual(barge.effects.map((effect) => effect.type), ["stop-timeline", "speak-ack"]);
  assert.equal(barge.effects[1].line, "ack-0");
  assert.equal(barge.state.phase, "ack");
  assert.equal(picks.length, 1);

  const again = stepDriveEar(barge.state, { type: "heard", text: "Sala,", narration: "ack-0" }, pick);
  assert.equal(again.effects.length, 0);
  assert.equal(again.state.phase, "ack");
  assert.equal(picks.length, 1);

  const waiting = stepDriveEar(barge.state, { type: "ack-done" }, pick);
  assert.equal(waiting.state.phase, "question");
  assert.equal(waiting.effects.length, 0);

  const asked = stepDriveEar(waiting.state, { type: "heard", text: "What is friction?", narration: "ack-0" }, pick);
  assert.equal(asked.state.phase, "answer");
  assert.deepEqual(asked.effects, [{ type: "ask", question: "What is friction?" }]);

  const back = stepDriveEar(asked.state, { type: "answer-done" }, pick);
  assert.equal(back.state.phase, "lesson");
  assert.deepEqual(back.effects, [{ type: "resume" }]);
  assert.equal(picks.length, 1);
});

test("Sala plus a question in the same breath is answered after one acknowledgement", () => {
  const pick = () => "Do you have a question?";
  const barge = stepDriveEar(
    initialDriveEar(),
    { type: "heard", text: "SALA, what is torque?", narration: "Torque is a turning force." },
    pick,
  );
  assert.equal(barge.effects[1].line, "Do you have a question?");
  const extended = stepDriveEar(
    barge.state,
    { type: "heard", text: "Sala, what is torque?", narration: "Do you have a question?" },
    pick,
  );
  const asked = stepDriveEar(extended.state, { type: "ack-done" }, pick);
  assert.deepEqual(asked.effects, [{ type: "ask", question: "what is torque?" }]);
});

test("the lesson saying Sala is not a barge-in, and silence returns to the lesson", () => {
  const narration = "Sala explains the brake system in detail today.";
  const echo = stepDriveEar(
    initialDriveEar(),
    { type: "heard", text: "Sala explains the brake system", narration },
    () => "unused",
  );
  assert.equal(echo.effects.length, 0);
  assert.equal(echo.state.phase, "lesson");

  const waiting = stepDriveEar(
    { phase: "question", pending: "", barge: "Sala", ack: "Do you have a question?" },
    { type: "silence" },
    () => "unused",
  );
  assert.equal(waiting.state.phase, "lesson");
  assert.deepEqual(waiting.effects, [{ type: "resume" }]);
});
