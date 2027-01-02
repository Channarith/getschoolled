import { clampPlaybackRate, heardPlaybackCommand, parsePlaybackCommand, savedDriveSegment } from "../playbackCommands";

const kind = (s: string) => parsePlaybackCommand(s)?.kind ?? null;

describe("playback commands", () => {
  test("short playback commands are recognized", () => {
    expect(kind("Pause")).toBe("pause");
    expect(kind("please stop the lesson")).toBe("pause");
    expect(kind("Resume.")).toBe("resume");
    expect(kind("keep going")).toBe("resume");
    expect(kind("next")).toBe("next");
    expect(kind("skip ahead")).toBe("next");
    expect(kind("go back")).toBe("previous");
    expect(kind("say that again")).toBe("repeat");
    expect(kind("start over")).toBe("restart");
    expect(kind("speed up")).toBe("faster");
    expect(kind("can you slow down")).toBe("slower");
    expect(kind("normal speed")).toBe("speed");
  });

  test("speed values are read and clamped to 0.75-2x", () => {
    expect(parsePlaybackCommand("speed 1.5")).toEqual({ kind: "speed", rate: 1.5 });
    expect(parsePlaybackCommand("set speed to 2")).toEqual({ kind: "speed", rate: 2 });
    expect(parsePlaybackCommand("0.5x")).toEqual({ kind: "speed", rate: 0.75 });
    expect(clampPlaybackRate(1.234)).toBe(1.23);
  });

  test("a wake word in front of a command still controls playback", () => {
    expect(heardPlaybackCommand("Sala, pause")?.kind).toBe("pause");
    expect(heardPlaybackCommand("hey Sala, next")?.kind).toBe("next");
    expect(heardPlaybackCommand("Sala resume the lesson")?.kind).toBe("resume");
    expect(heardPlaybackCommand("Sala, what is torque?")).toBeNull();
  });

  test("questions and long sentences are not commands", () => {
    expect(kind("why does the brake pause the car")).toBeNull();
    expect(kind("what is a feedback loop")).toBeNull();
    expect(kind("how do I go back to the highway after merging")).toBeNull();
    expect(kind("the next car should wait for the light to change")).toBeNull();
    expect(kind("explain how stopping distance works")).toBeNull();
    expect(kind("")).toBeNull();
  });

  test("Spanish short commands are recognized, accents optional", () => {
    expect(kind("Pausa")).toBe("pause");
    expect(kind("continúa")).toBe("resume");
    expect(kind("continua por favor")).toBe("resume");
    expect(kind("siguiente")).toBe("next");
    expect(kind("atrás")).toBe("previous");
    expect(kind("repite")).toBe("repeat");
    expect(kind("empieza de nuevo")).toBe("restart");
    expect(kind("más rápido")).toBe("faster");
    expect(kind("más lento")).toBe("slower");
    expect(parsePlaybackCommand("velocidad 1.5")).toEqual({ kind: "speed", rate: 1.5 });
    expect(parsePlaybackCommand("velocidad normal")).toEqual({ kind: "speed", rate: 1 });
  });

  test("Spanish questions and long sentences are not commands", () => {
    expect(kind("¿por qué el freno hace una pausa?")).toBeNull();
    expect(kind("¿qué es la siguiente señal?")).toBeNull();
    expect(kind("cómo continúa el camino después de la curva")).toBeNull();
    expect(kind("el coche de atrás debe esperar la luz verde")).toBeNull();
  });

  test("a reopened lesson continues at the saved segment", () => {
    expect(savedDriveSegment(4, 12)).toBe(4);
    expect(savedDriveSegment(12, 12)).toBe(0);
    expect(savedDriveSegment(undefined, 12)).toBe(0);
    expect(savedDriveSegment(1, 0)).toBe(0);
  });
});
