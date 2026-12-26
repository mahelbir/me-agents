import { test, expect, mock } from "claude-code/testing";
// @ts-ignore: the module is plain JavaScript.
import { toolText, batchesOf, modelId } from "../hooks/token-weather-usage.mjs";

// October 2, 2026, 13:00 UTC.
const NOW = Date.UTC(2026, 9, 2, 13, 0);
// The 5-hour reset time is shown in the machine's time zone.
const at = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
const LIMITS = [
  { kind: "seven_day", percentUsed: 59, resetsAt: new Date(NOW + 3 * 86_400_000).toISOString() },
  // 5 hours: 32% used, 2 of 5 hours elapsed (40%): behind time, green.
  { kind: "five_hour", percentUsed: 32, resetsAt: new Date(NOW + 3 * 3_600_000).toISOString() },
];

const appHost = () => ({ sessionId: "session-1", surfaces: ["desktop"] });

function appClock(on: any, host = appHost()) {
  on("session.surfaces", () => ({ value: host.surfaces }));
  return mock.clock(on, { now: NOW });
}

// below: what a mod placed after this one draws under the line.
function world(on: any, env: Record<string, string> = {}, stored: Record<string, unknown> = {}, below?: string, host = appHost()) {
  const clock = appClock(on, host);
  mock.store(on, stored);
  mock.env(on, env);
  on("session.id", () => ({ value: host.sessionId }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => (below ? $.ui.resolve(e).Text({ children: below }) : $.ui.resolve(e).Box({ children: [] })));
  return clock as any;
}

function withUsage(on: any, rateLimits: unknown[], context = { tokens: 107_000, window: 1_000_000, percent: 11 }) {
  on("session.usage", () => ({ value: { startedAt: NOW, context, rateLimits } }));
}

async function band($: any, surface: "terminal" | "desktop", columns = 200) {
  const ui = await $.ui.mount({ plugin: "token-weather-usage", surface, component: "AbovePrompt", props: { bodyColumns: columns } as any });
  // The hover cards' lines are hidden until hovered: left out of the band's texts.
  const hidden = ((await ui.findAll({ type: "Box" })) as any[])
    .filter((b) => b.props?.position === "absolute")
    .flatMap((b) => ((b.children ?? []) as any[]).map((t) => strings(t).join("")));
  const texts: string[] = [];
  for (const t of (await ui.findAll({ type: "Text" })) as any[]) {
    const i = hidden.indexOf(t.text);
    if (i >= 0) hidden.splice(i, 1);
    else texts.push(t.text);
  }
  return { ui, texts };
}

// The hover cards drawn inside the pills, as element descriptions.
async function cardNodes(ui: any): Promise<any[]> {
  const pills = ((await ui.findAll({ type: "Box" })) as any[]).filter((b) => b.key);
  return pills.flatMap((p) => ((p.children ?? []) as any[]).filter((c) => c && typeof c === "object" && c.props?.position === "absolute"));
}

// Every string beneath a drawn element description, in order.
function strings(node: any): string[] {
  if (node == null || node === false) return [];
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  if (Array.isArray(node)) return node.flatMap(strings);
  return strings(node.children ?? node.props?.children);
}

// The hover card of a pill (by its key), its lines joined by newlines; null without one.
async function cardOf(ui: any, pillKey: string): Promise<string | null> {
  const pill: any = await ui.find({ type: "Box", key: pillKey });
  const kids = (pill?.children ?? []) as any[];
  const card = kids.find((c) => c && typeof c === "object" && c.props?.position === "absolute");
  if (!card) return null;
  const lines = ((card.children ?? card.props?.children ?? []) as any[]).map((t) => strings(t).join(""));
  return lines.join("\n");
}

async function pillKeys(ui: any): Promise<string[]> {
  const row = ((await ui.findAll({ type: "Box" })) as any[]).find((b) => b.props?.flexWrap === "wrap");
  return (row.children as any[]).map((c) => c.props?.key ?? c.key);
}

async function pillText(ui: any, pillKey: string): Promise<string> {
  const pill: any = await ui.find({ type: "Box", key: pillKey });
  return ((pill?.children ?? []) as any[]).filter((c) => c?.props?.position !== "absolute").flatMap(strings).join(" ");
}

const NEW_SESSION_USAGE = { startedAt: NOW, context: { tokens: 0, window: 1_000_000, percent: 0 }, rateLimits: LIMITS, cost: { usd: 0 } };
const PILL_KEYS = ["gauge-5h", "gauge-7d", "context", "cache", "speed", "cost", "agents"];

test("standard, app: a new session shows every pill, a dash where nothing is measured and 0 where it is zero", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: NEW_SESSION_USAGE }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui } = await band($, "desktop");
  expect(await pillKeys(ui)).toEqual(PILL_KEYS);
  for (const key of ["context", "cache", "speed"]) expect(await pillText(ui, key)).toBe("—");
  expect(await pillText(ui, "cost")).toBe("$0");
  expect(await pillText(ui, "agents")).toBe("0");
  expect(await cardOf(ui, "context")).toBe("Appears with the next response.");
  expect(await cardOf(ui, "cache")).toBe("Appears with the next response.");
  expect(await cardOf(ui, "speed")).toBe("Appears with the next response of 100 tokens or more.");
  expect(await cardOf(ui, "cost")).toContain("Thread cost $0");
});

test("standard, terminal: only the figures that are there", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: NEW_SESSION_USAGE }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("32%");
  for (const text of ["—", "cache", "☀", "0", "$0", "≈ $0.00"]) expect(texts).not.toContain(text);
});

test("standard, app: the pills keep their places once the figures come", async ($, on) => {
  const clock = world(on);
  const usages = [NEW_SESSION_USAGE, { ...NEW_SESSION_USAGE, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, cost: { usd: 4 } }];
  let call = 0;
  on("session.usage", () => ({ value: usages[Math.min(call++, usages.length - 1)] }));
  on("agent.list", () => ({ value: [] }));
  on("turn.complete", () => ({ text: "" }));
  on("turn.step", async function* (_$: any, e: any) {
    yield { kind: "text", index: 0, text: "Hello" };
    await clock.advance(5_000);
    yield { kind: "text", index: 0, text: " there" };
    return { turnId: e.turnId, index: e.index, answer: "Hello there", toolUses: [], stopReason: "end_turn", usage: { ...HIT, output_tokens: 340 } };
  });
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  await $.turn.complete({ answer: "ok" } as any);
  const { ui, texts } = await band($, "desktop");
  expect(await pillKeys(ui)).toEqual(PILL_KEYS);
  expect(texts).not.toContain("—");
  for (const text of ["107k", "68 tok/s", "≈ $4"]) expect(texts).toContain(text);
});

test("standard, app: a limit whose window reset keeps its pill until the next reading", async ($, on) => {
  world(on);
  withUsage(on, [{ ...LIMITS[1], resetsAt: new Date(NOW - 60_000).toISOString() }, LIMITS[0]]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui } = await band($, "desktop");
  expect((await pillKeys(ui)).slice(0, 2)).toEqual(["gauge-5h", "gauge-7d"]);
  expect(await pillText(ui, "gauge-5h")).toBe("5h —");
  expect(await cardOf(ui, "gauge-5h")).toBe("Appears with the next reading.");
  expect(await pillText(ui, "gauge-7d")).toContain("59%");
});

const WEEK_ALONE_ENDS = [
  { name: "used up", percentUsed: 100, resetsAt: NOW + 86_400_000, day: "0% a day", week: "7d 100% │ 1d00h" },
  { name: "past the limit", percentUsed: 104, resetsAt: NOW + 86_400_000, day: "0% a day", week: "7d 104% │ 1d00h" },
  { name: "reset", percentUsed: 40, resetsAt: NOW - 60_000, day: "—", week: "7d —" },
];

for (const { name, percentUsed, resetsAt, day, week } of WEEK_ALONE_ENDS) {
  test(`standard, app: the weekly limit alone, ${name}, keeps its day pill`, async ($, on) => {
    world(on);
    withUsage(on, [{ kind: "seven_day", percentUsed, resetsAt: new Date(resetsAt).toISOString() }]);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    const { ui } = await band($, "desktop");
    expect((await pillKeys(ui)).slice(0, 2)).toEqual(["day", "gauge-7d"]);
    expect(await pillText(ui, "day")).toBe(day);
    expect(await pillText(ui, "gauge-7d")).toBe(week);
  });
}

test("standard, app: what does not apply to the session has no pill", async ($, on) => {
  world(on, { ANTHROPIC_BASE_URL: "https://llm.example.com/v1" });
  on("session.usage", () => ({ value: { ...NEW_SESSION_USAGE, rateLimits: [] } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui } = await band($, "desktop");
  expect(await pillKeys(ui)).toEqual(["context", "speed", "agents"]);
});

test("standard: nothing measured at all draws the app's pills and no terminal line", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: { startedAt: NOW, rateLimits: [] } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect(await pillKeys((await band($, "desktop")).ui)).toEqual(["context", "cache", "speed", "agents"]);
  expect((await band($, "terminal")).texts).toEqual([]);
});

test("standard, app: without a price, the 5-hour share takes the cost's place", async ($, on) => {
  world(on);
  on("turn.complete", () => ({ text: "" }));
  on("session.usage", () => ({ value: { ...NEW_SESSION_USAGE, cost: { usd: 4, hasUnknownPrice: true } } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  let { ui } = await band($, "desktop");
  expect(await pillKeys(ui)).toEqual(PILL_KEYS);
  expect(await pillText(ui, "cost")).toBe("—");
  expect(await cardOf(ui, "cost")).toBe("Appears with the next response.");
  await $.turn.complete({ answer: "ok" } as any);
  ({ ui } = await band($, "desktop"));
  expect(await pillText(ui, "cost")).toBe("+0% 5h");
});

test("standard, app: a clear empties the pills and keeps their places", async ($, on) => {
  world(on);
  on("session.end", (_$: any, e: any) => ({ sessionId: e.sessionId }));
  on("session.usage", () => ({ value: { ...NEW_SESSION_USAGE, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, cost: { usd: 4 } } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await ($ as any).session.end({ reason: "clear", sessionId: "session-1" } as any);
  const { ui } = await band($, "desktop");
  expect(await pillKeys(ui)).toEqual(PILL_KEYS);
  for (const key of ["context", "cache", "speed", "cost"]) expect(await pillText(ui, key)).toBe("—");
  expect(((await ui.findAll({ type: "Svg" })) as any[]).some((s) => s.props?.alt === "Session cost")).toBe(true);
});

const WAITING_LANGUAGES = [
  { lang: "fr_FR.UTF-8", response: "S’affiche à la prochaine réponse.", speed: "S’affiche à la prochaine réponse d’au moins 100 tokens.", cost: "0 $" },
  { lang: "ru_RU.UTF-8", response: "Появится со следующим ответом.", speed: "Появится со следующим ответом от 100 токенов.", cost: "0 $" },
];

for (const { lang, response, speed, cost } of WAITING_LANGUAGES) {
  test(`standard, app: a new session in ${lang}`, async ($, on) => {
    world(on, { LANG: lang });
    on("session.usage", () => ({ value: NEW_SESSION_USAGE }));
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    const { ui } = await band($, "desktop");
    expect(await cardOf(ui, "context")).toBe(response);
    expect(await cardOf(ui, "speed")).toBe(speed);
    expect(await pillText(ui, "cost")).toBe(cost);
  });
}

for (const surface of ["terminal", "desktop"] as const) {
  test(`band ${surface}`, async ($, on) => {
    world(on);
    withUsage(on, LIMITS);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    const { ui, texts } = await band($, surface);
    // The context in tokens alone; the weather word goes to the icon's tooltip.
    expect(texts).toContain("107k");
    expect(texts).not.toContain("11% context");
    expect(texts).toContain("5h");
    expect(texts).toContain("32%");
    const dot = surface === "terminal" ? "· " : "";
    // The time left alone; the reset time is in the clock's tooltip.
    expect(texts).toContain(`${dot}3h00`);
    expect(texts).not.toContain(`${dot}3h00 → ${at(NOW + 3 * 3_600_000)}`);
    expect(texts).toContain("59%");
    // Running out before the reset: the terminal keeps the countdown, the app shows the warning in its place.
    if (surface === "terminal") expect(texts).toContain(`${dot}3d00h`);
    else {
      expect(texts).not.toContain("3d00h");
      expect(texts.some((t) => /^⚠ \S/.test(t) && !t.startsWith("⚠ out"))).toBe(true);
    }
    // No request yet: the app's pills wait with a dash, the terminal leaves them out.
    expect(texts.includes("—")).toBe(surface === "desktop");
    expect(texts).not.toContain("cache");
    if (surface === "desktop") {
      const svgs = (await ui.findAll({ type: "Svg" })) as any[];
      // The weather word sits in the context pill's hover card; no drawing is interactive any more
      // (the app shows no SVG tooltip).
      expect(svgs.some((s) => s.props?.alt === "Clear · 11% of 1M")).toBe(true);
      expect(await cardOf(ui, "context")).toBe("Clear · 11% of 1M");
      for (const s of svgs) expect(s.props?.isInteractive).toBeFalsy();
      // Hover cards: hidden, revealed by the pill's hover, in the theme's colors.
      const cards = await cardNodes(ui);
      expect(cards.length).toBeGreaterThan(0);
      for (const c of cards) {
        expect(c.props?.display).toBe("none");
        expect((c.hover ?? c.props?.hover)?.display).toBe("flex");
        expect(c.props?.backgroundColor).toBe("background");
        expect(c.props?.key).toBeUndefined();
      }
      // Pills: tinted and rounded, without the border's vertical padding.
      const pills = ((await ui.findAll({ type: "Box" })) as any[]).filter((b) => b.props?.backgroundColor && b.props?.position !== "absolute");
      // 5 hours, 7 days, context, cache, speed, the last prompt's 5-hour share, agents.
      expect(pills.length).toBe(7);
      for (const p of pills) {
        expect(p.props?.borderStyle).toBe("round");
        expect(p.props?.paddingY).toBe(0);
      }
    } else {
      expect(texts).toContain("☀");
      expect(texts).not.toContain("Clear");
    }
    // 5 hours before 7 days, whatever the order received.
    expect(texts.indexOf("5h")).toBeLessThan(texts.indexOf("7d"));
    expect(texts.indexOf("7d")).toBeLessThan(texts.indexOf("107k"));
    if (surface === "desktop") expect(texts.indexOf("107k")).toBeLessThan(texts.indexOf("—"));
    // A single reading: no turns chart yet.
    expect(texts).not.toContain("turns");
    // Outside an alert, the percentage keeps the theme's color.
    const value: any = await ui.find({ type: "Text", text: "59%" });
    expect(value?.props?.color).toBeUndefined();
    expect(value?.props?.bold).toBe(true);
  });
}

// The language option (en, fr) is not tested here: test(name, { options }, body) does not reach
// register() in Claude Code 2.1.286. It was checked in a real session instead.
test("keeps what later mods draw under the line", async ($, on) => {
  world(on, {}, {}, "drawn after this mod");
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("drawn after this mod");
  expect(texts.indexOf("107k")).toBeLessThan(texts.indexOf("drawn after this mod"));
});

test("auto: French when LANG is French", async ($, on) => {
  world(on, { LANG: "fr_FR.UTF-8" });
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("107k");
  expect(texts).toContain("32 %");
  expect(texts).toContain("7j");
  expect(texts).toContain("· 3j00h");
});

test("auto: LC_ALL comes before LANG", async ($, on) => {
  world(on, { LC_ALL: "fr_CA.UTF-8", LANG: "en_US.UTF-8" });
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("7j");
});

test("auto: Russian when LANG is Russian", async ($, on) => {
  world(on, { LANG: "ru_RU.UTF-8" });
  withUsage(on, LIMITS);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("107k");
  expect(texts).toContain("5ч");
  expect(texts).toContain("7д");
  expect(texts).toContain("· 3д00ч");
  expect(texts).toContain("кэш");
});

test("auto: English when LANG is another language", async ($, on) => {
  world(on, { LANG: "de_DE.UTF-8" });
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("7d");
});

test("a window that already reset is hidden in the terminal", async ($, on) => {
  world(on);
  withUsage(on, [
    { kind: "five_hour", percentUsed: 80, resetsAt: new Date(NOW - 60_000).toISOString() },
    { kind: "seven_day", percentUsed: 59, resetsAt: new Date(NOW + 3 * 86_400_000).toISOString() },
  ]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).not.toContain("5h");
  expect(texts).toContain("7d");
});

for (const surface of ["terminal", "desktop"] as const) {
  test(`turns after two readings ${surface}`, async ($, on) => {
    world(on);
    on("turn.complete", () => ({ text: "" }));
    // 4 readings: +20k, +80k, +10k tokens.
    const fills = [10, 12, 20, 21];
    let call = 0;
    on("session.usage", () => {
      const percent = fills[Math.min(call++, fills.length - 1)];
      return { value: { startedAt: NOW, context: { tokens: percent * 10_000, window: 1_000_000, percent }, rateLimits: LIMITS } };
    });
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    for (let i = 0; i < 3; i++) await ($ as any).turn.complete({ answer: "ok" } as any);
    const { ui, texts } = await band($, surface);
    expect(texts).toContain("210k");
    expect(texts).toContain("▲ +10k");
    if (surface === "terminal") {
      expect(texts).toContain("☀");
      // Earlier prompts in grey (+20k then +80k, the heaviest), current prompt (+10k) in color.
      expect(texts).toContain("▃█");
      const now: any = await ui.find({ type: "Text", text: "▂" });
      expect(now?.props?.color).toBe("yellow");
    } else {
      const svgs = (await ui.findAll({ type: "Svg" })) as any[];
      // Drawn weather icon, turn bars, two gauges; every drawing carries its alt text.
      const alts = svgs.map((s) => String(s.props?.alt ?? ""));
      expect(alts.every((a) => a.length > 0)).toBe(true);
      expect(alts.filter((a) => a.startsWith("Tokens added") || a.includes(" used") || a.startsWith("Clear")).length).toBe(4);
      // Small icons: gauge, calendar, two reset clocks, cache.
      for (const a of ["5-hour limit", "7-day limit", "Resets in", "Prompt cache"]) expect(alts).toContain(a);
      expect(texts).not.toContain("☀");
    }
  });
}

test("on start, the shared reading wins over an old local one", async ($, on) => {
  // Another session measured 63% two minutes ago.
  world(on, {}, {
    limits: { at: NOW - 120_000, list: [{ kind: "five_hour", percentUsed: 63, resetsAt: new Date(NOW + 3 * 3_600_000).toISOString() }] },
  });
  // This idle session still holds an old reading at 34%.
  withUsage(on, [{ kind: "five_hour", percentUsed: 34, resetsAt: new Date(NOW + 3 * 3_600_000).toISOString() }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("63%");
  expect(texts).not.toContain("34%");
});

test("alert: percentage in red at 90% or more", async ($, on) => {
  world(on);
  withUsage(on, [{ kind: "five_hour", percentUsed: 95, resetsAt: new Date(NOW + 3 * 3_600_000).toISOString() }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui } = await band($, "desktop");
  const value: any = await ui.find({ type: "Text", text: "95%" });
  expect(value?.props?.color).toBe("red");
});

const TONE_CASES = [
  { name: "up to 6 points ahead of time stays green", used: 45, leftHours: 3, color: "#3fa66b" },
  { name: "more than 6 points ahead turns yellow", used: 47, leftHours: 3, color: "#d9962b" },
  { name: "more than 12 points ahead turns red", used: 53, leftHours: 3, color: "#d64545" },
  { name: "75% used turns yellow even behind time", used: 75, leftHours: 1, color: "#d9962b" },
  { name: "the window's first 10% shows no pace color", used: 20, leftHours: 4.75, color: "#3fa66b" },
];

for (const toneCase of TONE_CASES) {
  test(`tone: ${toneCase.name}`, async ($, on) => {
    world(on);
    withUsage(on, [{ kind: "five_hour", percentUsed: toneCase.used, resetsAt: new Date(NOW + toneCase.leftHours * 3_600_000).toISOString() }]);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    const { ui } = await band($, "desktop");
    const bars = ((await ui.findAll({ type: "Svg" })) as any[]).filter((x) => x.props?.height === 9);
    const bar = bars.find((x) => String(x.props?.alt).startsWith("5h"));
    expect(String(bar?.props?.source)).toContain(toneCase.color);
  });
}

test("narrow terminal: no bar, no detail", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal", 60);
  expect(texts).toContain("32%");
  expect(texts).not.toContain("━");
  expect(texts).not.toContain("· 3h00");
});

test("after a restart, the turn bars come back", async ($, on) => {
  appClock(on);
  mock.env(on, {});
  // In-memory store: this session already had 3 readings (+20k, then +80k); another one has slept for 9 days.
  const store = new Map<string, unknown>([
    ["turns:session-1", { at: NOW - 60_000, readings: [10, 12, 20].map((p) => ({ tokens: p * 10_000, window: 1_000_000, percent: p })) }],
    ["turns:old-session", { at: NOW - 9 * 86_400_000, readings: [] }],
  ]);
  on("store.get", (_$: any, e: any) => ({ value: store.get(e.key) }));
  on("store.set", (_$: any, e: any) => (store.set(e.key, e.value), { value: undefined }));
  on("store.delete", (_$: any, e: any) => (store.delete(e.key), { value: undefined }));
  on("store.keys", () => ({ value: [...store.keys()] }));
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  // On reopening, the context equals the last reading: no duplicate reading.
  withUsage(on, LIMITS, { tokens: 200_000, window: 1_000_000, percent: 20 });
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("▲ +80k");
  // The session idle for more than 8 days is deleted, not this one.
  await settled();
  expect(store.has("turns:old-session")).toBe(false);
  expect(store.has("turns:session-1")).toBe(true);
  store.set("turns:older-session", { at: NOW - 9 * 86_400_000, readings: [] });
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  await settled();
  expect(store.has("turns:older-session")).toBe(true);
});

for (const surface of ["terminal", "desktop"] as const) {
  test(`gap with elapsed time hatched ${surface}`, async ($, on) => {
    world(on);
    withUsage(on, [
      // 5 hours: 74% used, window 99% over: margin left.
      { kind: "five_hour", percentUsed: 74, resetsAt: new Date(NOW + 3 * 60_000).toISOString() },
      // 7 days: 80% used for 57% elapsed: ahead of time (alert).
      { kind: "seven_day", percentUsed: 80, resetsAt: new Date(NOW + 3 * 86_400_000).toISOString() },
    ]);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    const { ui } = await band($, surface);
    if (surface === "terminal") {
      const dashes = (await ui.findAll({ type: "Text", text: "╍" })) as any[];
      // 6 cells: 2 grey margin cells (5 h), 2 red cells ahead (7 d).
      expect(dashes.filter((d) => d.props?.dimColor).length).toBe(2);
      expect(dashes.filter((d) => d.props?.color === "red").length).toBe(2);
    } else {
      const svgs = (await ui.findAll({ type: "Svg" })) as any[];
      const gauges = svgs.filter((s) => String(s.props?.alt ?? "").includes("used"));
      expect(gauges.length).toBe(2);
      for (const g of gauges) expect(String(g.props?.source)).toContain("<pattern");
      expect(svgs.some((s) => String(s.props?.source).includes("#4f8ef7"))).toBe(false);
    }
  });
}

// ---------- The weekly limit alone (no 5-hour window) ----------

// 2 of 7 days elapsed, 26% used: the week ends around 91%; 74% left over 5 days, 15% a day.
const WEEK_ALONE = [{ kind: "seven_day", percentUsed: 26, resetsAt: new Date(NOW + 5 * 86_400_000).toISOString() }];
const resetDay = (ms: number) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(ms).getDay()];
const CARD_RULE = "─".repeat(12);
const pad2 = (n: number) => String(n).padStart(2, "0");
const momentText = (ms: number, days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], separator = "/") => {
  const d = new Date(ms);
  return `${days[d.getDay()]} ${pad2(d.getDate())}${separator}${pad2(d.getMonth() + 1)} ${at(ms)}`;
};

test("week alone, app: a day pill before the week's, which says where the week ends", async ($, on) => {
  // A reading from the day before: 20% then, so 6 points today.
  world(on, {}, { week: [{ at: NOW - 86_400_000, used: 20, resetsAt: WEEK_ALONE[0].resetsAt }] });
  withUsage(on, WEEK_ALONE);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "desktop");
  const row = ((await ui.findAll({ type: "Box" })) as any[]).find((b) => b.props?.flexWrap === "wrap");
  const keys = (row.children as any[]).map((c) => c.props?.key ?? c.key);
  expect(keys.slice(0, 3)).toEqual(["day", "gauge-7d", "context"]);
  expect(texts).toContain("15%");
  expect(texts).toContain("a day");
  const end = `→ 91% ${resetDay(NOW + 5 * 86_400_000)}`;
  expect(texts).toContain(end);
  // The countdown left the pill for its card.
  expect(texts).not.toContain("5d00h");
  const reset = `Resets: ${momentText(NOW + 5 * 86_400_000)} (in 5d00h)`;
  expect(await cardOf(ui, "gauge-7d")).toBe(`This week's speed: 91% used at the reset.\n${CARD_RULE}\n${reset}`);
  expect(await cardOf(ui, "day")).toBe(`74% left. Use 15% a day or less.\nToday: +6%.\n${CARD_RULE}\n${reset}`);
  const footer: any = await ui.find({ type: "Text", text: reset });
  expect(footer?.props?.bold).toBe(true);
  // Alone, the week's bar is twice as long.
  const bar = ((await ui.findAll({ type: "Svg" })) as any[]).find((x) => x.props?.height === 9);
  expect(bar?.props?.width).toBe(136);
  expect(String(bar?.props?.source)).toContain('viewBox="0 0 136 9"');
});

test("week alone, terminal: the budget and the week's end on the line", async ($, on) => {
  world(on);
  withUsage(on, WEEK_ALONE);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("15%/day");
  expect(texts).toContain(`· 5d00h → 91% ${resetDay(NOW + 5 * 86_400_000)}`);
});

test("week alone: no projection in the week's first day, the countdown stays", async ($, on) => {
  world(on);
  withUsage(on, [{ kind: "seven_day", percentUsed: 4, resetsAt: new Date(NOW + 6.5 * 86_400_000).toISOString() }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "desktop");
  expect(texts).toContain("6d12h");
  expect(texts.some((t) => t.startsWith("→"))).toBe(false);
  // 96% over 6.5 days.
  expect(texts).toContain("15%");
  // The week began today: everything used was used today.
  expect(await cardOf(ui, "day")).toContain("Today: +4%.");
});

test("with a 5-hour window: no day pill, the week keeps its countdown", async ($, on) => {
  world(on);
  withUsage(on, [...WEEK_ALONE, LIMITS[1]]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "desktop");
  const bars = ((await ui.findAll({ type: "Svg" })) as any[]).filter((x) => x.props?.height === 9);
  expect(bars.map((x) => x.props?.width)).toEqual([68, 68]);
  expect(await ui.find({ type: "Box", key: "day" }).catch(() => null)).toBeFalsy();
  expect(texts).toContain("5d00h");
  expect(texts.some((t) => t.startsWith("→"))).toBe(false);
});

test("a 5-hour window that already reset: no bar, and the week stays as on a 5-hour plan", async ($, on) => {
  world(on);
  withUsage(on, [...WEEK_ALONE, { kind: "five_hour", percentUsed: 80, resetsAt: new Date(NOW - 3_600_000).toISOString() }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "desktop");
  const bars = ((await ui.findAll({ type: "Svg" })) as any[]).filter((x) => x.props?.height === 9);
  expect(bars.map((x) => x.props?.width)).toEqual([68]);
  expect(await ui.find({ type: "Box", key: "day" }).catch(() => null)).toBeFalsy();
  expect(texts).toContain("5d00h");
  expect(texts.some((t) => t.startsWith("→"))).toBe(false);
});

// workWeek (#11): the 7-day pace counts Monday to Friday only. NOW is a Friday, 13:00 UTC: the
// week of LIMITS (reset Monday 13:00) has 4 workdays gone and 5 in all, whatever the time zone
// between UTC-12 and UTC+10.
test("workWeek: the week's pace over workdays, no run-out warning", { options: { workWeek: true } }, async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "desktop");
  // 59% used with 80% of the workdays gone: behind time, green; the full week (57%) said ahead.
  const bars = ((await ui.findAll({ type: "Svg" })) as any[]).filter((x) => x.props?.height === 9);
  const week = bars.find((x) => String(x.props?.alt).startsWith("7d"));
  expect(String(week?.props?.source)).toContain("#3fa66b");
  // 41% left needs 2.8 workdays at this pace: the weekend and Monday morning come first.
  expect(texts.some((t) => t.startsWith("⚠"))).toBe(false);
  expect(texts).toContain("3d00h");
  expect(await cardOf(ui, "gauge-7d")).toContain("Speed counts workdays only (Mon–Fri).");
});

test("workWeek off: the full week, as before", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "desktop");
  expect(texts.some((t) => /^⚠ \S/.test(t))).toBe(true);
  expect(String(await cardOf(ui, "gauge-7d"))).not.toContain("workdays");
});

test("workWeek, weekly limit alone: a workday's budget and the week's end", { options: { workWeek: true } }, async ($, on) => {
  world(on);
  withUsage(on, WEEK_ALONE);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "desktop");
  // 74% left over 3 workdays (Friday afternoon, Monday, Tuesday, Wednesday morning).
  expect(texts).toContain("25%");
  // 26% in 2 workdays, 5 in the window: the week ends around 65%.
  expect(texts).toContain(`→ 65% ${resetDay(NOW + 5 * 86_400_000)}`);
  expect(await cardOf(ui, "day")).toContain("Speed counts workdays only (Mon–Fri).");
});

// ---------- Prompt cache and cost ----------

// One main-loop request answered with this usage.
async function step($: any, usage: Record<string, unknown>, model = "claude-opus-5-5") {
  const stream = $.turn.step({ turnId: "t", index: 0, model, messageCount: 2 });
  for await (const _ of stream) {
  }
  return stream.result;
}

function engineStep(on: any, usages: Record<string, unknown>[]) {
  let call = 0;
  on("turn.step", async function* () {
    const usage = usages[Math.min(call++, usages.length - 1)];
    const queued = next.shift();
    return { turnId: "t", index: 0, answer: "", toolUses: (queued?.uses ?? []).map((name) => ({ name, input: {} })), stopReason: queued?.stop ?? "end_turn", usage };
  });
}

const HIT = { model: "claude-opus-5-5", input_tokens: 300, cache_read_input_tokens: 98_000, cache_creation_input_tokens: 1_700, output_tokens: 500 };
const MISS = { model: "claude-opus-5-5", input_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 99_700, output_tokens: 500 };

// The mod's list prices for the models used here, USD per million tokens (Anthropic, 2026-10-07).
// Haiku 5.5 costs 5× more past 100k tokens of prompt.
const PRICE: Record<string, { input: number; read: number }> = {
  "claude-opus-5-5": { input: 4, read: 0.2 },
  "claude-sonnet-5-5": { input: 2, read: 0.1 },
  "claude-haiku-5-5": { input: 0.1, read: 0.01 },
  "claude-haiku-5-5 over 100k": { input: 0.5, read: 0.05 },
  "claude-haiku-4-5": { input: 1, read: 0.1 },
};
// LIMITS means a subscription within its plan: the 1-hour lifetime, whose cache writes cost 2× input.
const write1h = (model = "claude-opus-5-5") => 2 * PRICE[model].input;
const readCost = (tokens: number, model = "claude-opus-5-5") => (tokens * PRICE[model].read) / 1e6;
const rewriteCost = (tokens: number, model = "claude-opus-5-5") => (tokens * write1h(model)) / 1e6;
const savedBy = (read: number, model = "claude-opus-5-5") => (read * (PRICE[model].input - PRICE[model].read)) / 1e6;
// The mod's money format, for amounts between a cent and 100 dollars.
const en$ = (usd: number) => `$${usd.toFixed(2)}`;
const fr$ = (usd: number) => `${usd.toFixed(2).replace(".", ",")} $`;

// The cache pill's hover card in the app; null without one.
async function cacheTip(ui: any): Promise<string | null> {
  return cardOf(ui, "cache");
}

test("cache: share read and time left on a subscription (1 hour)", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  const { ui, texts } = await band($, "terminal");
  expect(texts).toContain("cache");
  // 98% served: the time left alone (1 hour, counted from the request's start).
  expect(texts).not.toContain("98%");
  expect(texts).toContain("1h00");
  const time: any = await ui.find({ type: "Text", text: "1h00" });
  expect(time?.props?.bold).toBe(true);
  expect(time?.props?.color).toBeUndefined();
});

test("cache: yellow under 10 minutes, then expired with /compact", async ($, on) => {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, {});
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  withUsage(on, LIMITS);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  await (clock as any).advance(55 * 60_000);
  let { ui, texts } = await band($, "terminal");
  expect(texts).toContain("5 min");
  const soon: any = await ui.find({ type: "Text", text: "5 min" });
  expect(soon?.props?.color).toBe("#a8690a");
  // What letting it lapse costs: the 107k context written again (1 hour lifetime), dim.
  const stake: any = await ui.find({ type: "Text", text: `· ${en$(rewriteCost(107_000))} at stake` });
  expect(stake?.props?.dimColor).toBe(true);
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain(`${en$(rewriteCost(107_000))} at stake`);
  const yellow: any = await desktop.ui.find({ type: "Text", text: "5 min" });
  expect(yellow?.props?.color).toBe("#a8690a");
  expect(await cacheTip(desktop.ui)).toBe(
    `The cache expires at ${at(NOW + 3_600_000)}. Send your next message before then, or it writes 107k tokens again (≈ ${en$(rewriteCost(107_000))} instead of ≈ ${en$(readCost(107_000))}).`,
  );
  await (clock as any).advance(6 * 60_000);
  ({ ui, texts } = await band($, "terminal"));
  expect(texts).toContain("expired");
  // 107k of context: past 100k, what gets written again, its price, and /compact before going on.
  expect(texts).toContain(`· 107k to rewrite ≈ ${en$(rewriteCost(107_000))} · /compact`);
  const expired: any = await ui.find({ type: "Text", text: "expired" });
  expect(expired?.props?.color).toBe("red");
});

test("cache: a miss after a model change names the cause", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  engineStep(on, [HIT, { ...MISS, model: "claude-sonnet-5-5" }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  await step($, MISS, "claude-sonnet-5-5");
  const { texts } = await band($, "terminal");
  expect(texts).toContain("0%");
  // The surcharge: 99.7k tokens written (Sonnet 5.5, 1 hour) instead of read from the cache.
  const surcharge = (99_700 * (write1h("claude-sonnet-5-5") - PRICE["claude-sonnet-5-5"].read)) / 1e6;
  expect(texts).toContain(`· missed · model changed · +${en$(surcharge)}`);
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain(`missed · model changed · +${en$(surcharge)}`);
  expect(await cacheTip(desktop.ui)).toBe(
    `This message read only 0% from the cache (model changed): it wrote 99.7k tokens again, ≈ ${en$(surcharge)} more than a message served by the cache.`,
  );
});

test("cache: Haiku 5.5 priced by prompt size", async ($, on) => {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, {});
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  withUsage(on, LIMITS);
  const haiku = { ...HIT, model: "claude-haiku-5-5" };
  engineStep(on, [haiku]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, haiku, "claude-haiku-5-5");
  await (clock as any).advance(55 * 60_000);
  // The 107k context is past 100k: written again at the higher price.
  const over = "claude-haiku-5-5 over 100k";
  const { texts } = await band($, "desktop");
  expect(texts).toContain(`${en$(rewriteCost(107_000, over))} at stake`);
  expect(texts).not.toContain(`${en$(rewriteCost(107_000, "claude-haiku-5-5"))} at stake`);
});

test("cache: 5 minutes on an API key (no plan window)", async ($, on) => {
  world(on);
  withUsage(on, []);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("5 min");
});

const PROVIDER_ENVS = [
  { name: "a gateway", env: { ANTHROPIC_BASE_URL: "https://llm.example.com/v1" }, isShown: false },
  { name: "Bedrock", env: { CLAUDE_CODE_USE_BEDROCK: "1" }, isShown: false },
  { name: "Anthropic's own address", env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com" }, isShown: true },
];

for (const provider of PROVIDER_ENVS) {
  test(`cache: ${provider.name} without promptCacheTtl ${provider.isShown ? "keeps" : "hides"} the cache`, async ($, on) => {
    world(on, provider.env);
    withUsage(on, []);
    engineStep(on, [HIT]);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    await step($, HIT);
    const { texts } = await band($, "terminal");
    expect(texts.includes("cache")).toBe(provider.isShown);
    const desktop = await band($, "desktop");
    expect(!!(await desktop.ui.find({ type: "Box", key: "cache" }))).toBe(provider.isShown);
  });
}

test("cache: a gateway with promptCacheTtl shows the cache at that lifetime", async ($, on) => {
  world(on, { ANTHROPIC_BASE_URL: "https://llm.example.com/v1" });
  on("settings.read", () => ({ value: { promptCacheTtl: "1h" } }));
  withUsage(on, []);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("cache");
  expect(texts).toContain("1h00");
});

test("cache: promptCacheTtl wins over the guess, and the card says where it comes from", async ($, on) => {
  world(on);
  on("settings.read", () => ({ value: { promptCacheTtl: "1h" } }));
  withUsage(on, []);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  const { ui, texts } = await band($, "desktop");
  expect(texts).toContain("1h00");
  expect((await cacheTip(ui))?.split("\n")[0]).toBe(`Cache warm until ${at(NOW + 3_600_000)} (1-hour lifetime, set in settings).`);
});

const ZAI_ENV = { ANTHROPIC_BASE_URL: "https://api.z.ai/api/anthropic", ANTHROPIC_AUTH_TOKEN: "zai-test-token" };
const CODEXBAR_APP = "/Applications/CodexBar.app/Contents/Helpers/CodexBarCLI";
const ZAI_USAGE = JSON.stringify([
  {
    provider: "zai",
    source: "api",
    usage: {
      primary: { usedPercent: 41, windowMinutes: 300, resetsAt: new Date(NOW + 2 * 3_600_000).toISOString() },
      secondary: { usedPercent: 12, windowMinutes: 10080, resetsAt: new Date(NOW + 4 * 86_400_000).toISOString() },
      tertiary: { usedPercent: 3, windowMinutes: 43200, resetsAt: new Date(NOW + 20 * 86_400_000).toISOString() },
    },
  },
]);
const ZAI_FAILURE = JSON.stringify([{ provider: "zai", source: "auto", error: { message: "No available fetch strategy for zai.", kind: "provider", code: 1 } }]);
async function settled() {
  for (let tick = 0; tick < 50; tick++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function answerCommands(on: any, answer: (e: any) => any) {
  on("process.spawn", async function* (_$: any, e: any, next: any) {
    const run = answer(e);
    if (run === "hangs") {
      await new Promise((resolve) => next.signal.addEventListener("abort", resolve));
      return { value: { code: null, signal: "SIGTERM" } };
    }
    if (run.deny) return run;
    if (run.value.stdout) yield { stream: "stdout", text: run.value.stdout };
    return { value: { code: run.value.exitCode, signal: null } };
  });
}

function codexbarRuns(on: any, answer: (e: any) => unknown) {
  const runs: any[] = [];
  answerCommands(on, (e) => {
    runs.push(e);
    return answer(e);
  });
  return runs;
}

const ranWith = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: "", isStdoutTruncated: false, isStderrTruncated: false } });

test("codexbar: a z.ai session draws its 5-hour and weekly limits from CodexBar", async ($, on) => {
  world(on, ZAI_ENV);
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { texts } = await band($, "terminal");
  expect(texts).toContain("5h");
  expect(texts).toContain("41%");
  expect(texts).toContain("7d");
  expect(texts).toContain("12%");
  expect(texts.indexOf("5h")).toBeLessThan(texts.indexOf("107k"));
  expect(runs[0].argv).toEqual([CODEXBAR_APP, "usage", "--provider", "zai", "--format", "json"]);
  expect(runs[0].env?.Z_AI_API_KEY).toBe("zai-test-token");
});

test("codexbar: a window other than 5 hours or 7 days gets a gauge named by its length, after them", async ($, on) => {
  world(on, ZAI_ENV);
  withUsage(on, []);
  codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { texts } = await band($, "terminal");
  expect(texts).toContain("30d");
  expect(texts).toContain("3%");
  expect(texts.indexOf("7d")).toBeLessThan(texts.indexOf("30d"));
  expect(texts.indexOf("30d")).toBeLessThan(texts.indexOf("107k"));
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain("30d");
});

test("codexbar: the app missing, the codexbar command on PATH runs instead", async ($, on) => {
  world(on, ZAI_ENV);
  withUsage(on, []);
  on("fs.exists", () => ({ value: false }));
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { texts } = await band($, "terminal");
  expect(runs.map((r) => r.argv[0])).toEqual(["codexbar"]);
  expect(texts).toContain("41%");
});

test("codexbar: an installed app's failed or timed-out run is not run again from PATH", async ($, on) => {
  world(on, ZAI_ENV);
  withUsage(on, []);
  on("fs.exists", () => ({ value: true }));
  const runs = codexbarRuns(on, () => ({ deny: "timed out" }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.map((r) => r.argv[0])).toEqual([CODEXBAR_APP]);
});

test("codexbar: idle sessions check every minute, and limits CodexBar stopped reporting fade out after 3 minutes", async ($, on) => {
  const clock = world(on, ZAI_ENV);
  withUsage(on, []);
  let answer = ranWith(ZAI_USAGE);
  const runs = codexbarRuns(on, () => answer);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  answer = ranWith(ZAI_FAILURE, 1);
  await clock.advance(2 * 60_000);
  await settled();
  expect(runs.length).toBe(3);
  expect((await band($, "terminal")).texts).toContain("41%");
  await clock.advance(2 * 60_000);
  await settled();
  const { texts } = await band($, "terminal");
  expect(texts).not.toContain("41%");
  expect(texts).not.toContain("5h");
  const { ui } = await band($, "desktop");
  expect(await pillText(ui, "gauge-5h")).toBe("5h —");
  expect(await cardOf(ui, "gauge-5h")).toBe("Appears with the next reading.");
});

async function advanceMinutes(clock: any, minutes: number) {
  for (let minute = 0; minute < minutes; minute++) {
    await clock.advance(60_000);
    await settled();
  }
}

test("codexbar: sessions share one check a minute: a session started 30 s after another's check runs nothing", async ($, on) => {
  const clock = world(on, ZAI_ENV);
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.length).toBe(1);
  await clock.advance(30_000);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.length).toBe(1);
  expect((await band($, "terminal")).texts).toContain("41%");
  await advanceMinutes(clock, 1);
  expect(runs.length).toBe(2);
});

test("codexbar: after failed checks the next waits 1, 2, then 4 minutes", async ($, on) => {
  const clock = world(on, ZAI_ENV);
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(ZAI_FAILURE, 1));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  await advanceMinutes(clock, 7);
  expect(runs.length).toBe(4);
});

test("codexbar: Bedrock checks once an hour, and its reading stays shown in between", async ($, on) => {
  const clock = world(on, { CLAUDE_CODE_USE_BEDROCK: "1" });
  withUsage(on, []);
  const bedrockUsage = JSON.stringify([{ provider: "bedrock", usage: { primary: null, secondary: null, tertiary: null, providerCost: { used: 30, limit: 120, currencyCode: "USD" } } }]);
  const runs = codexbarRuns(on, () => ranWith(bedrockUsage));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  await advanceMinutes(clock, 59);
  expect(runs.length).toBe(1);
  expect((await band($, "terminal")).texts).toContain("25%");
  await advanceMinutes(clock, 1);
  expect(runs.length).toBe(2);
});

test("codexbar: a budget window that repeats the spend limit shows once, a different one stays", async ($, on) => {
  const monthEnd = new Date(NOW + 20 * 86_400_000).toISOString();
  const payloadOf = (budgetPercent: number) => [
    {
      provider: "bedrock",
      usage: {
        primary: { usedPercent: budgetPercent, windowMinutes: null, resetsAt: monthEnd },
        secondary: null,
        tertiary: null,
        providerCost: { used: 30, limit: 120, currencyCode: "USD", resetsAt: monthEnd },
      },
    },
  ];
  const runs = await codexbarSession($, on, { CLAUDE_CODE_USE_BEDROCK: "1" }, payloadOf(25));
  expect(runs.length).toBe(1);
  const texts = (await band($, "terminal")).texts;
  expect(texts.filter((t: string) => t === "25%").length).toBe(1);
});

test("codexbar: a window with the spend limit's reset but another share keeps its own gauge", async ($, on) => {
  const monthEnd = new Date(NOW + 20 * 86_400_000).toISOString();
  await codexbarSession($, on, { CLAUDE_CODE_USE_BEDROCK: "1" }, [
    {
      provider: "bedrock",
      usage: {
        primary: { usedPercent: 60, windowMinutes: null, resetsAt: monthEnd },
        secondary: null,
        tertiary: null,
        providerCost: { used: 30, limit: 120, currencyCode: "USD", resetsAt: monthEnd },
      },
    },
  ]);
  const texts = (await band($, "terminal")).texts;
  expect(texts).toContain("60%");
  expect(texts).toContain("25%");
});

test("codexbar: a session that ends stops its checks", async ($, on) => {
  const clock = world(on, ZAI_ENV);
  withUsage(on, []);
  on("session.end", (_$: any, e: any) => ({ sessionId: e.sessionId }));
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  await ($ as any).session.end({ reason: "logout", sessionId: "session-1" } as any);
  await advanceMinutes(clock, 3);
  expect(runs.length).toBe(1);
});

test("codexbar: a reading stored under the provider alone is not another account's", async ($, on) => {
  world(on, ZAI_ENV, { "limits:zai": { at: NOW, list: LIMITS } });
  withUsage(on, []);
  codexbarRuns(on, () => ranWith(ZAI_FAILURE, 1));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect((await band($, "terminal")).texts).not.toContain("32%");
});

test("codexbar: a provider's spend limit keeps its gauge, the cost at Anthropic's prices is hidden", async ($, on) => {
  world(on, { ANTHROPIC_BASE_URL: "https://openrouter.ai/api", ANTHROPIC_AUTH_TOKEN: "t" });
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: [], cost: { usd: 3 } } }));
  codexbarRuns(on, () => ranWith(JSON.stringify([{ provider: "openrouter", usage: { primary: null, secondary: null, tertiary: null, providerCost: { used: 30, limit: 120, currencyCode: "USD" } } }])));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { ui, texts } = await band($, "desktop");
  expect(texts).toContain("25%");
  expect(await ui.find({ type: "Box", key: "cost" })).toBeFalsy();
});

const GATEWAY_ENV = { ANTHROPIC_BASE_URL: "https://llm.example.com/anthropic", ANTHROPIC_AUTH_TOKEN: "gateway-test-token" };

async function codexbarSession($: any, on: any, env: Record<string, string>, payload: unknown = []) {
  world(on, env);
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(JSON.stringify(payload)));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  return runs;
}

const CODEXBAR_ROUTE_CASES = [
  { url: "https://api.kimi.com/coding/", argv: ["--provider", "kimi"], env: { KIMI_CODE_API_KEY: "t" } },
  { url: "https://api.kimi.ai/coding/", argv: ["--provider", "kimi"], env: { KIMI_CODE_API_KEY: "t", KIMI_CODE_BASE_URL: "https://api.kimi.ai/coding/v1" } },
  { url: "https://api.moonshot.cn/anthropic", argv: ["--provider", "moonshot"], env: { MOONSHOT_API_KEY: "t", MOONSHOT_REGION: "china" } },
  { url: "https://api.minimax.io/anthropic", argv: ["--provider", "minimax"], env: { MINIMAX_CODING_API_KEY: "t" } },
  { url: "https://token-plan-cn.xiaomimimo.com/anthropic", argv: ["--provider", "mimo"], env: { MIMO_API_KEY: "t", MIMO_TOKEN_PLAN_REGION: "cn" } },
  { url: "https://api.xiaomimimo.com/anthropic", argv: ["--provider", "mimo"], env: {} },
  { url: "https://api.siliconflow.com", argv: ["--provider", "siliconflow"], env: { SILICONFLOW_API_KEY: "t", SILICONFLOW_BASE_URL: "https://api.siliconflow.com" } },
  { url: "https://coding-intl.dashscope.aliyuncs.com/apps/anthropic", argv: ["--provider", "alibaba", "--source", "api"], env: { ALIBABA_CODING_PLAN_API_KEY: "t" } },
  { url: "https://opencode.ai/zen/go", argv: ["--provider", "opencodego", "--source", "api"], env: { OPENCODE_API_KEY: "t" } },
  { url: "https://opencode.ai/zen", argv: ["--provider", "opencode"], env: {} },
  { url: "https://api.deepseek.com/anthropic", argv: ["--provider", "deepseek", "--source", "api"], env: { DEEPSEEK_API_KEY: "t" } },
  { url: "https://openrouter.ai/api", argv: ["--provider", "openrouter"], env: { OPENROUTER_API_KEY: "t" } },
  { url: "https://api.x.ai/v1", argv: ["--provider", "xai"], env: {} },
  { url: "https://api.commandcode.ai/provider", argv: ["--provider", "commandcode", "--source", "api"], env: { COMMAND_CODE_API_KEY: "t" } },
  { url: "https://bedrock-runtime.eu-west-1.amazonaws.com", argv: ["--provider", "bedrock"], env: { AWS_REGION: "eu-west-1" } },
];

for (const route of CODEXBAR_ROUTE_CASES) {
  test(`codexbar route: ${route.url}`, async ($, on) => {
    const runs = await codexbarSession($, on, { ANTHROPIC_BASE_URL: route.url, ANTHROPIC_AUTH_TOKEN: "t" });
    expect(runs[0].argv.slice(1)).toEqual(["usage", ...route.argv, "--format", "json"]);
    expect(runs[0].env ?? {}).toEqual(route.env);
  });
}

test("codexbar route: Bedrock through CLAUDE_CODE_USE_BEDROCK", async ($, on) => {
  const runs = await codexbarSession($, on, { CLAUDE_CODE_USE_BEDROCK: "1" });
  expect(runs[0].argv.slice(1, 4)).toEqual(["usage", "--provider", "bedrock"]);
});

test("codexbar: named and extra windows get their titles; placeholders and balance flags none", async ($, on) => {
  await codexbarSession($, on, ZAI_ENV, [
    {
      provider: "zai",
      source: "api",
      rateWindowLabels: { primary: "Session", secondary: "Weekly", tertiary: "Monthly" },
      usage: {
        primary: { usedPercent: 41, windowMinutes: 300, resetsAt: new Date(NOW + 2 * 3_600_000).toISOString() },
        secondary: { usedPercent: 12, windowMinutes: 10080, resetsAt: new Date(NOW + 4 * 86_400_000).toISOString() },
        tertiary: { usedPercent: 0, windowMinutes: null, resetDescription: "$5.00 (Paid / Granted)" },
        extraRateWindows: [
          { id: "zai-mcp", title: "MCP", usageKnown: true, window: { usedPercent: 64, resetsAt: new Date(NOW + 9 * 86_400_000).toISOString() } },
          { id: "zai-ghost", title: "Ghost", usageKnown: false, window: { usedPercent: 99 } },
          { id: "zai-fake", title: "Fake", usageKnown: true, window: { usedPercent: 98, isSyntheticPlaceholder: true } },
        ],
      },
    },
  ]);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("MCP");
  expect(texts).toContain("64%");
  expect(texts).not.toContain("Ghost");
  expect(texts).not.toContain("Fake");
  expect(texts).not.toContain("Monthly");
  expect(texts.indexOf("7d")).toBeLessThan(texts.indexOf("MCP"));
});

test("codexbar: a spend limit becomes a gauge, a balance its own pill after the limits", async ($, on) => {
  await codexbarSession($, on, { ANTHROPIC_BASE_URL: "https://openrouter.ai/api", ANTHROPIC_AUTH_TOKEN: "t" }, [
    { provider: "openrouter", source: "api", usage: { primary: null, secondary: null, tertiary: null, providerCost: { used: 30, limit: 120, currencyCode: "USD", balance: 12.4 } } },
  ]);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("$");
  expect(texts).toContain("25%");
  expect(texts).toContain("$12.40 left");
  expect(texts.indexOf("$12.40 left")).toBeLessThan(texts.indexOf("107k"));
});

test("codexbar: a balance read from a detail row or the login line", async ($, on) => {
  await codexbarSession($, on, { ANTHROPIC_BASE_URL: "https://api.moonshot.ai/anthropic", ANTHROPIC_AUTH_TOKEN: "t" }, [
    { provider: "moonshot", source: "api", usage: { primary: null, secondary: null, tertiary: null, loginMethod: "Balance: ¥45.20" } },
  ]);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("¥45.20 left");
});

test("codexbar: a balance from a detail row", async ($, on) => {
  await codexbarSession($, on, { ANTHROPIC_BASE_URL: "https://api.siliconflow.com", ANTHROPIC_AUTH_TOKEN: "t" }, [
    { provider: "siliconflow", source: "api", usage: { primary: null, secondary: null, tertiary: null, details: [{ title: "Account", rows: [{ label: "Purchased", value: "$3.00" }, { label: "Balance", value: "$7.25" }] }] } },
  ]);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("$7.25 left");
});

test("codexbar: Doubao refreshes after a turn like any other provider", async ($, on) => {
  const clock = world(on, { ANTHROPIC_BASE_URL: "https://ark.cn-beijing.volces.com/api/coding", ANTHROPIC_AUTH_TOKEN: "t" });
  withUsage(on, []);
  on("turn.complete", () => ({ text: "" }));
  const runs = codexbarRuns(on, () => ranWith("[]"));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs[0].env).toEqual({ ARK_API_KEY: "t" });
  await clock.advance(61_000);
  await $.turn.complete({ turnId: "t", reason: "answer", answer: "" } as any);
  await settled();
  expect(runs.length).toBe(2);
});

test("codexbar route: a path prefix matches whole segments only", async ($, on) => {
  const runs = await codexbarSession($, on, { ANTHROPIC_BASE_URL: "https://opencode.ai/zenith", ANTHROPIC_AUTH_TOKEN: "t" });
  expect(runs.length).toBe(0);
});

test("codexbar route: Bedrock chosen for an unknown address keeps the machine's region", { options: { codexbarProvider: "bedrock" } }, async ($, on) => {
  const runs = await codexbarSession($, on, GATEWAY_ENV);
  expect(runs[0].argv.slice(1, 4)).toEqual(["usage", "--provider", "bedrock"]);
  expect(runs[0].env ?? {}).not.toHaveProperty("AWS_REGION");
});

test("codexbar: an address no route knows runs nothing on auto", async ($, on) => {
  world(on, GATEWAY_ENV);
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.length).toBe(0);
});

test("codexbar: the provider option covers an address no route knows", { options: { codexbarProvider: "zai" } }, async ($, on) => {
  world(on, GATEWAY_ENV);
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { texts } = await band($, "terminal");
  expect(runs[0].argv.slice(1)).toEqual(["usage", "--provider", "zai", "--format", "json"]);
  expect(runs[0].env?.Z_AI_API_KEY).toBe("gateway-test-token");
  expect(texts).toContain("41%");
});

test("codexbar: a self-hosted gateway gets the session's address and key", { options: { codexbarProvider: "litellm" } }, async ($, on) => {
  const runs = await codexbarSession($, on, GATEWAY_ENV);
  expect(runs[0].argv.slice(1, 4)).toEqual(["usage", "--provider", "litellm"]);
  expect(runs[0].env).toEqual({ LITELLM_BASE_URL: "https://llm.example.com", LITELLM_API_KEY: "gateway-test-token" });
});

test("codexbar: off runs nothing, even on a known address", { options: { codexbarProvider: "off" } }, async ($, on) => {
  world(on, ZAI_ENV);
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.length).toBe(0);
});

const CCSWITCH_HOME = "/Users/test";
const CCSWITCH_ENV = { ANTHROPIC_BASE_URL: "http://127.0.0.1:15721", ANTHROPIC_AUTH_TOKEN: "PROXY_MANAGED", HOME: CCSWITCH_HOME };
const CCSWITCH_DESKTOP_ENV = { ANTHROPIC_BASE_URL: "http://127.0.0.1:15721/claude-desktop", ANTHROPIC_AUTH_TOKEN: "ccswitch-gateway-token", HOME: CCSWITCH_HOME };
const COMMANDCODE_PROFILE = { env: { ANTHROPIC_BASE_URL: "https://api.commandcode.ai/provider/v1", ANTHROPIC_AUTH_TOKEN: "commandcode-key" } };
const DEEPSEEK_PROFILE = { env: { ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic", ANTHROPIC_API_KEY: "deepseek-key" } };
const usageOf = (provider: string, usedPercent: number) =>
  JSON.stringify([{ provider, source: "api", usage: { primary: { usedPercent, windowMinutes: 300, resetsAt: new Date(NOW + 2 * 3_600_000).toISOString() } } }]);

// CC Switch's own files: its settings name the current provider, its database holds that provider's profile.
function ccswitch(on: any, settings: Record<string, string> | null, profileOf: () => unknown, usage: (provider: string) => string) {
  on("fs.read", (_$: any, e: any) => (settings && e.path === `${CCSWITCH_HOME}/.cc-switch/settings.json` ? { value: JSON.stringify(settings) } : { deny: "missing" }));
  const runs: any[] = [];
  answerCommands(on, (e) => {
    runs.push(e);
    if (e.argv[0] !== "sqlite3") return ranWith(usage(e.argv[e.argv.indexOf("--provider") + 1]));
    const profile = profileOf();
    return profile ? ranWith(JSON.stringify([{ settings_config: JSON.stringify(profile) }])) : ranWith("", 1);
  });
  return {
    queries: () => runs.filter((r) => r.argv[0] === "sqlite3"),
    checks: () => runs.filter((r) => r.argv[0] !== "sqlite3"),
  };
}

test("codexbar: CC Switch's local routing asks CodexBar about the provider behind it, with that provider's key", async ($, on) => {
  world(on, CCSWITCH_ENV);
  withUsage(on, []);
  const runs = ccswitch(on, { currentProviderClaude: "cc-1" }, () => COMMANDCODE_PROFILE, (provider) => usageOf(provider, 41));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const [query] = runs.queries();
  expect(query.argv.slice(0, 3)).toEqual(["sqlite3", "-readonly", "-json"]);
  expect(query.argv[3]).toBe(`${CCSWITCH_HOME}/.cc-switch/cc-switch.db`);
  expect(query.argv[4]).toContain("app_type = 'claude'");
  expect(query.argv[4]).toContain("id = 'cc-1'");
  const [check] = runs.checks();
  expect(check.argv.slice(1)).toEqual(["usage", "--provider", "commandcode", "--source", "api", "--format", "json"]);
  expect(check.env).toEqual({ COMMAND_CODE_API_KEY: "commandcode-key" });
  const { texts } = await band($, "terminal");
  expect(texts).toContain("41%");
});

test("codexbar: Claude Desktop routed by CC Switch reads its desktop provider", async ($, on) => {
  world(on, CCSWITCH_DESKTOP_ENV);
  withUsage(on, []);
  const runs = ccswitch(on, { currentProviderClaude: "cc-1", currentProviderClaudeDesktop: "desk-1" }, () => DEEPSEEK_PROFILE, (provider) => usageOf(provider, 23));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.queries()[0].argv[4]).toContain("app_type = 'claude-desktop'");
  expect(runs.queries()[0].argv[4]).toContain("id = 'desk-1'");
  const [check] = runs.checks();
  expect(check.argv.slice(1, 4)).toEqual(["usage", "--provider", "deepseek"]);
  expect(check.env).toEqual({ DEEPSEEK_API_KEY: "deepseek-key" });
  const { texts } = await band($, "desktop");
  expect(texts).toContain("23%");
});

test("codexbar: a provider switched in CC Switch mid-session takes over the limits at the next minute", async ($, on) => {
  const clock = world(on, CCSWITCH_ENV);
  withUsage(on, []);
  let profile: unknown = COMMANDCODE_PROFILE;
  const runs = ccswitch(on, { currentProviderClaude: "cc-1" }, () => profile, (provider) => usageOf(provider, provider === "deepseek" ? 67 : 41));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  profile = DEEPSEEK_PROFILE;
  await clock.advance(61_000);
  await settled();
  expect(runs.checks().map((r) => r.argv[r.argv.indexOf("--provider") + 1])).toEqual(["commandcode", "deepseek"]);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("67%");
  expect(texts).not.toContain("41%");
});

test("codexbar: CC Switch's placeholder key never reaches CodexBar", { options: { codexbarProvider: "commandcode" } }, async ($, on) => {
  world(on, CCSWITCH_ENV);
  withUsage(on, []);
  const runs = ccswitch(on, null, () => null, (provider) => usageOf(provider, 41));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const [check] = runs.checks();
  expect(check.argv.slice(1, 4)).toEqual(["usage", "--provider", "commandcode"]);
  expect(check.env ?? {}).toEqual({});
});

const LOCAL_PROXY_ENV = { ANTHROPIC_BASE_URL: "http://127.0.0.1:8317", ANTHROPIC_AUTH_TOKEN: "local-proxy-key", HOME: CCSWITCH_HOME };

test("codexbar: another local proxy reads nothing of CC Switch's, and runs nothing on auto", async ($, on) => {
  world(on, LOCAL_PROXY_ENV);
  withUsage(on, []);
  const runs = ccswitch(on, { currentProviderClaude: "cc-1" }, () => COMMANDCODE_PROFILE, (provider) => usageOf(provider, 41));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.queries().length + runs.checks().length).toBe(0);
});

test("codexbar: a provider chosen behind another local proxy never gets that proxy's key", { options: { codexbarProvider: "commandcode" } }, async ($, on) => {
  world(on, LOCAL_PROXY_ENV);
  withUsage(on, []);
  const runs = ccswitch(on, { currentProviderClaude: "cc-1" }, () => COMMANDCODE_PROFILE, (provider) => usageOf(provider, 41));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.queries().length).toBe(0);
  const [check] = runs.checks();
  expect(check.argv.slice(1, 4)).toEqual(["usage", "--provider", "commandcode"]);
  expect(check.env ?? {}).toEqual({});
});

test("codexbar: a gateway on this machine keeps the session's address and key", { options: { codexbarProvider: "litellm" } }, async ($, on) => {
  const runs = await codexbarSession($, on, { ANTHROPIC_BASE_URL: "http://localhost:4000", ANTHROPIC_AUTH_TOKEN: "litellm-key" });
  expect(runs[0].argv.slice(1, 4)).toEqual(["usage", "--provider", "litellm"]);
  expect(runs[0].env).toEqual({ LITELLM_BASE_URL: "http://localhost:4000", LITELLM_API_KEY: "litellm-key" });
});

test("codexbar: off reads nothing of CC Switch's", { options: { codexbarProvider: "off" } }, async ($, on) => {
  world(on, CCSWITCH_ENV);
  withUsage(on, []);
  const runs = ccswitch(on, { currentProviderClaude: "cc-1" }, () => COMMANDCODE_PROFILE, (provider) => usageOf(provider, 41));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect(runs.queries().length + runs.checks().length).toBe(0);
});

test("codexbar: the provider option never overrides an Anthropic session", { options: { codexbarProvider: "zai" } }, async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { texts } = await band($, "terminal");
  expect(runs.length).toBe(0);
  expect(texts).toContain("32%");
});

test("codexbar: an Anthropic session never runs CodexBar", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { texts } = await band($, "terminal");
  expect(runs.length).toBe(0);
  expect(texts).toContain("32%");
});

test("codexbar: a failed fetch draws no limits, and never Anthropic's shared reading", async ($, on) => {
  world(on, ZAI_ENV, { limits: { at: NOW, list: LIMITS } });
  withUsage(on, []);
  codexbarRuns(on, () => ranWith(ZAI_FAILURE, 1));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  const { texts } = await band($, "terminal");
  expect(texts).not.toContain("5h");
  expect(texts).not.toContain("32%");
});

test("codexbar: limits refresh after a turn once a minute has passed", async ($, on) => {
  const clock = world(on, ZAI_ENV);
  withUsage(on, []);
  on("turn.complete", () => ({ text: "" }));
  let answer = ZAI_USAGE;
  const runs = codexbarRuns(on, () => ranWith(answer));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  answer = ZAI_USAGE.replace('"usedPercent":41', '"usedPercent":57');
  await $.turn.complete({ turnId: "t", reason: "answer", answer: "" } as any);
  await settled();
  expect(runs.length).toBe(1);
  await clock.advance(61_000);
  await $.turn.complete({ turnId: "t", reason: "answer", answer: "" } as any);
  await settled();
  expect(runs.length).toBe(2);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("57%");
});

test("cost: under half a dollar, the app says less than one", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: 0.42 } } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect((await band($, "desktop")).texts).toContain("< $1");
  expect((await band($, "terminal")).texts).toContain("≈ $0.42");
});

test("cost: shown in dollars, French format", async ($, on) => {
  world(on, { LANG: "fr_FR.UTF-8" });
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: 4.321 } } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  for (const surface of ["terminal", "desktop"] as const) {
    const { ui, texts } = await band($, surface);
    // The app's pill shows whole dollars, the card the cents.
    expect(texts).toContain(surface === "terminal" ? "≈ 4,32 $" : "≈ 4 $");
    if (surface === "desktop") {
      expect(await cardOf(ui, "cost")).toContain("≈ 4,32 $");
      const svgs = (await ui.findAll({ type: "Svg" })) as any[];
      expect(svgs.some((s) => s.props?.alt === "Coût du fil" && String(s.props?.source).includes("#b8892a"))).toBe(true);
    }
  }
});

test("cost: the last prompt's share, next to the total in the terminal, in the card in the app", async ($, on) => {
  world(on);
  on("turn.complete", () => ({ text: "" }));
  const costs = [4.0, 4.84];
  let call = 0;
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000 + call * 1_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: costs[Math.min(call++, costs.length - 1)] } } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await ($ as any).turn.complete({ answer: "ok" } as any);
  const terminal = await band($, "terminal");
  expect(terminal.texts).toContain("≈ $4.84");
  expect(terminal.texts).toContain("(+$0.84)");
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain("≈ $5");
  expect(desktop.texts).not.toContain("+$0.84");
  expect(await cardOf(desktop.ui, "cost")).toBe(
    "Thread cost ≈ $4.84\nAt API prices: a subscription is not billed per token, this counts toward its limits.\nLast prompt: +$0.84",
  );
});

const SPEED_REPLY = { waitMs: 2_000, streamMs: 5_000, tokens: 340 };

async function speedSession($: any, on: any, replies: Array<Record<string, any>>, env: Record<string, string> = {}) {
  const clock = world(on, env);
  withUsage(on, LIMITS);
  on("agent.list", () => ({ value: [] }));
  on("turn.complete", () => ({ text: "" }));
  let call = 0;
  on("turn.step", async function* (_$: any, e: any) {
    const reply = replies[Math.min(call++, replies.length - 1)];
    await clock.advance(reply.waitMs);
    yield { kind: "text", index: 0, text: "Hello" };
    await clock.advance(reply.streamMs);
    yield { kind: "text", index: 0, text: " there" };
    return { turnId: e.turnId, index: e.index, answer: "Hello there", toolUses: [], serverToolUses: reply.serverToolUses?.(clock.now()), stopReason: reply.isInterrupted ? null : "end_turn", usage: { ...HIT, model: e.model, output_tokens: reply.tokens } };
  });
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
}

async function speedStep($: any, input: Record<string, unknown> = {}) {
  const stream = $.turn.step({ turnId: "prompt-1", index: 0, model: "claude-opus-5-5", messageCount: 2, ...input });
  const texts: string[] = [];
  let piece = await stream.next();
  while (!piece.done) {
    texts.push(piece.value.text);
    piece = await stream.next();
  }
  return { texts, response: piece.value };
}

test("speed: the last response's tokens per second, the first token's wait in the card", async ($, on) => {
  await speedSession($, on, [SPEED_REPLY]);
  const { texts, response } = await speedStep($);
  expect(texts).toEqual(["Hello", " there"]);
  expect(response.answer).toBe("Hello there");
  expect((await band($, "terminal")).texts).toContain("68 tok/s");
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain("68 tok/s");
  expect(await cardOf(desktop.ui, "speed")).toBe("Last response: first token after 2 s\nLast prompt: 68 tok/s on average");
});

const SPEED_SKIPPED_REPLIES = [
  { name: "few tokens in one burst", waitMs: 1_000, streamMs: 4, tokens: 34 },
  { name: "many tokens in under a second", waitMs: 1_000, streamMs: 600, tokens: 300 },
  { name: "few tokens over a slow stream", waitMs: 1_000, streamMs: 5_000, tokens: 50 },
  { name: "an interrupted response", waitMs: 1_000, streamMs: 5_000, tokens: 900, isInterrupted: true },
  { name: "a stream frozen while the computer slept", waitMs: 1_000, streamMs: 600_000, tokens: 1_000 },
  { name: "a buffered response delivered faster than any model writes", waitMs: 1_000, streamMs: 1_100, tokens: 20_000 },
];

for (const skippedReply of SPEED_SKIPPED_REPLIES) {
  test(`speed: ${skippedReply.name}: no figure at first, then the last one stays`, async ($, on) => {
    await speedSession($, on, [skippedReply, SPEED_REPLY, skippedReply]);
    await speedStep($);
    expect((await band($, "terminal")).texts.join(" ")).not.toContain("tok/s");
    await speedStep($);
    await speedStep($);
    const desktop = await band($, "desktop");
    expect(desktop.texts).toContain("68 tok/s");
    expect(await cardOf(desktop.ui, "speed")).toBe("Last response: first token after 2 s\nLast prompt: 68 tok/s on average");
  });
}

test("speed: the average covers one prompt's responses by their time, a new prompt starts over", async ($, on) => {
  await speedSession($, on, [SPEED_REPLY, { waitMs: 1_500, streamMs: 10_000, tokens: 1_000 }, { waitMs: 800, streamMs: 2_000, tokens: 100 }]);
  await speedStep($);
  await speedStep($, { index: 1 });
  let desktop = await band($, "desktop");
  expect(desktop.texts).toContain("100 tok/s");
  expect(await cardOf(desktop.ui, "speed")).toBe("Last response: first token after 1.5 s\nLast prompt: 89 tok/s on average");
  await speedStep($, { turnId: "prompt-2" });
  desktop = await band($, "desktop");
  expect(desktop.texts).toContain("50 tok/s");
  expect(await cardOf(desktop.ui, "speed")).toBe("Last response: first token after 0.8 s\nLast prompt: 50 tok/s on average");
});

test("speed: a tool the API runs inside the response does not slow the figure", async ($, on) => {
  const serverToolUses = (now: number) => [{ id: "s1", name: "advisor", input: {}, startedAt: now - 12_000, endedAt: now - 2_000 }];
  await speedSession($, on, [{ waitMs: 2_000, streamMs: 15_000, tokens: 340, serverToolUses }]);
  await speedStep($);
  expect((await band($, "terminal")).texts).toContain("68 tok/s");
});

test("speed: another model's short answer drops the figure of the model before", async ($, on) => {
  await speedSession($, on, [SPEED_REPLY, { waitMs: 500, streamMs: 4, tokens: 20 }]);
  await speedStep($);
  await speedStep($, { model: "claude-haiku-5-5" });
  expect((await band($, "terminal")).texts.join(" ")).not.toContain("tok/s");
});

test("speed: a subagent's response leaves the figure alone", async ($, on) => {
  await speedSession($, on, [SPEED_REPLY, { waitMs: 500, streamMs: 2_000, tokens: 400 }]);
  await speedStep($);
  await speedStep($, { agentId: "h1", model: "claude-haiku-5-5" });
  expect((await band($, "terminal")).texts).toContain("68 tok/s");
});

const SPEED_LANGUAGES = [
  { lang: "fr_FR.UTF-8", pill: "68 tok/s", card: "Dernière réponse : premier token après 1,5 s\nDernier message : 68 tok/s en moyenne" },
  { lang: "ru_RU.UTF-8", pill: "68 ток/с", card: "Последний ответ: первый токен через 1,5 с\nПоследний промпт: в среднем 68 ток/с" },
];

for (const { lang, pill, card } of SPEED_LANGUAGES) {
  test(`speed: labels in ${lang}`, async ($, on) => {
    await speedSession($, on, [{ ...SPEED_REPLY, waitMs: 1_500 }], { LANG: lang });
    await speedStep($);
    const desktop = await band($, "desktop");
    expect(desktop.texts).toContain(pill);
    expect(await cardOf(desktop.ui, "speed")).toBe(card);
  });
}

test("speed: hidden when the terminal is short of room", async ($, on) => {
  await speedSession($, on, [SPEED_REPLY]);
  await speedStep($);
  expect((await band($, "terminal", 60)).texts).not.toContain("68 tok/s");
});

test("speed: back after a restart, gone after a clear", async ($, on) => {
  on("session.end", (_$: any, e: any) => ({ sessionId: e.sessionId }));
  await speedSession($, on, [SPEED_REPLY]);
  await speedStep($);
  await $.turn.complete({ answer: "ok" } as any);
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain("68 tok/s");
  expect(await cardOf(desktop.ui, "speed")).toBe("Last response: first token after 2 s\nLast prompt: 68 tok/s on average");
  await ($ as any).session.end({ reason: "clear", sessionId: "session-1" } as any);
  expect((await band($, "terminal")).texts).not.toContain("68 tok/s");
});

test("desktop icons: the bolt is the speed's, the cache has a clock face", async ($, on) => {
  await speedSession($, on, [SPEED_REPLY]);
  await speedStep($);
  const { ui } = await band($, "desktop");
  const svgs = (await ui.findAll({ type: "Svg" })) as any[];
  const source = (alt: string) => String(svgs.find((s) => s.props?.alt === alt)?.props?.source);
  expect(source("Output speed")).toContain('d="M13.2 2 4 13.6h7.2');
  expect(source("Prompt cache")).toContain('<circle cx="12" cy="12" r="9"');
  expect(source("Prompt cache")).not.toBe(source("Resets in"));
});

const GATEWAY_CACHE_ENV = { ANTHROPIC_BASE_URL: "https://llm.example.com/v1" };
const AGENT_WORK = { input_tokens: 2_000, cache_read_input_tokens: 70_000, cache_creation_input_tokens: 6_000, output_tokens: 20_000 };

async function pricedSession($: any, on: any, env: Record<string, string>, sessionCost: Record<string, unknown>) {
  const clock = world(on, env);
  on("settings.read", () => ({ value: { promptCacheTtl: "1h" } }));
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: [], cost: sessionCost } }));
  on("agent.list", () => ({ value: [{ id: "h1", description: "List the files", type: "Explore", status: "completed" }] }));
  on("turn.complete", () => ({ text: "" }));
  engineStep(on, [HIT, { ...AGENT_WORK, model: "claude-haiku-5-5" }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  const stream = $.turn.step({ turnId: "t", index: 0, model: "claude-haiku-5-5", effort: "medium", agentId: "h1", messageCount: 2 });
  for await (const _ of stream) {
  }
  await $.turn.complete({ answer: "ok", agentId: "h1" } as any);
  await $.turn.complete({ answer: "ok" } as any);
  await clock.advance(55 * 60_000);
}

test("cost: a gateway's address hides every dollar, the tokens stay", async ($, on) => {
  await pricedSession($, on, GATEWAY_CACHE_ENV, { usd: 10 });
  const terminal = await band($, "terminal");
  expect(terminal.texts).toContain("cache");
  expect(terminal.texts).toContain("· 107k at stake");
  expect(terminal.texts.some((t: string) => t.includes("$"))).toBe(false);
  const desktop = await band($, "desktop");
  expect(desktop.texts.some((t: string) => t.includes("$"))).toBe(false);
  expect(await desktop.ui.find({ type: "Box", key: "cost" })).toBeFalsy();
  expect(String(await cacheTip(desktop.ui))).not.toContain("$");
  const card = String(await cardOf(desktop.ui, "agents"));
  expect(card).toContain("Haiku 5.5 · 1 agent");
  expect(card).not.toContain("$");
  expect(card).not.toContain("main thread");
});

test("cost: Bedrock keeps the dollars", { options: { codexbarProvider: "off" } }, async ($, on) => {
  await pricedSession($, on, { CLAUDE_CODE_USE_BEDROCK: "1" }, { usd: 10 });
  const terminal = await band($, "terminal");
  expect(terminal.texts).toContain("≈ $10.00");
  expect(terminal.texts).toContain(`· ${en$(rewriteCost(107_000))} at stake`);
  expect(String(await cardOf((await band($, "desktop")).ui, "agents"))).toContain("Haiku 5.5 · 1 agent: ≈ $");
});

test("cost: a thread with a model of no known price shows no cost", async ($, on) => {
  await pricedSession($, on, {}, { usd: 10, hasUnknownPrice: true });
  const desktop = await band($, "desktop");
  expect(await desktop.ui.find({ type: "Box", key: "cost" })).toBeFalsy();
  expect(String(await cardOf(desktop.ui, "agents"))).not.toContain("main thread");
  expect((await band($, "terminal")).texts.some((t: string) => t.startsWith("≈ $"))).toBe(false);
});

const BEDROCK_URL_CASES = [
  { name: "a gateway's address hides", url: "https://litellm.example.com/bedrock", isPriced: false },
  { name: "its own address keeps", url: "https://bedrock-runtime.us-east-1.amazonaws.com", isPriced: true },
];

for (const urlCase of BEDROCK_URL_CASES) {
  test(`cost: Bedrock through ${urlCase.name} the dollars`, { options: { codexbarProvider: "off" } }, async ($, on) => {
    await pricedSession($, on, { CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_BEDROCK_BASE_URL: urlCase.url }, { usd: 10 });
    const terminal = await band($, "terminal");
    expect(terminal.texts.some((t: string) => t.includes("$"))).toBe(urlCase.isPriced);
  });
}

test("cost: with no known price, the last prompt's 5-hour share still shows", async ($, on) => {
  world(on);
  on("turn.complete", () => ({ text: "" }));
  const fives = [30, 32.5];
  let call = 0;
  on("session.usage", () => {
    const five = fives[Math.min(call++, fives.length - 1)];
    return { value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: [{ ...LIMITS[1], percentUsed: five }, LIMITS[0]], cost: { usd: 4, hasUnknownPrice: true } } };
  });
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await ($ as any).turn.complete({ answer: "ok" } as any);
  expect((await band($, "terminal")).texts).toContain("+2.5% 5h");
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain("+2.5% 5h");
  expect(await cardOf(desktop.ui, "cost")).toBeNull();
});

test("clear: the old conversation leaves the band, and saves go under the new session id", async ($, on) => {
  appClock(on);
  mock.env(on, {});
  const store = new Map<string, unknown>();
  on("store.get", (_$: any, e: any) => ({ value: store.get(e.key) }));
  on("store.set", (_$: any, e: any) => (store.set(e.key, e.value), { value: undefined }));
  on("store.delete", (_$: any, e: any) => (store.delete(e.key), { value: undefined }));
  on("store.keys", () => ({ value: [...store.keys()] }));
  let sessionId = "session-1";
  on("session.id", () => ({ value: sessionId }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("session.end", (_$: any, e: any) => ({ sessionId: e.sessionId }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  on("turn.complete", () => ({ text: "" }));
  withUsage(on, LIMITS);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  expect((await band($, "terminal")).texts).toContain("1h00");
  sessionId = "session-2";
  await ($ as any).session.end({ reason: "clear", sessionId: "session-1" } as any);
  expect((await band($, "terminal")).texts).not.toContain("1h00");
  await ($ as any).turn.complete({ answer: "ok" } as any);
  expect(store.has("turns:session-2")).toBe(true);
});

test("cache: a provider that reports no cache tokens shows the time alone, never 0%", async ($, on) => {
  world(on, GATEWAY_CACHE_ENV);
  on("settings.read", () => ({ value: { promptCacheTtl: "1h" } }));
  withUsage(on, []);
  const silent = { model: "glm-4.6", input_tokens: 99_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 500 };
  const half = { ...silent, input_tokens: 50_000, cache_read_input_tokens: 49_000 };
  engineStep(on, [silent, half]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, silent, "glm-4.6");
  const terminal = await band($, "terminal");
  expect(terminal.texts).toContain("1h00");
  expect(terminal.texts).not.toContain("0%");
  expect(String(await cacheTip((await band($, "desktop")).ui))).not.toContain("read from the cache");
  await step($, half, "glm-4.6");
  expect((await band($, "terminal")).texts).toContain("49%");
});

test("agents: a pill while subagents run, gone once they finish", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  let list = [
    { id: "a1", description: "Review the diff", type: "Plan", status: "running" },
    { id: "a2", description: "Search the repo", type: "Explore", status: "running" },
    { id: "a0", description: "Earlier", type: "Explore", status: "completed" },
  ];
  on("agent.list", () => ({ value: list }));
  on("turn.complete", () => ({ text: "" }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain("2 running · 2");
  const card = String(await cardOf(desktop.ui, "agents"));
  expect(card).toContain("Agents in this thread: 2 (2 running)");
  expect(card).toContain("Running: Plan · “Review the diff” · < 1 min");
  expect((await band($, "terminal")).texts).toContain("2 running · 2");
  list = list.map((a) => ({ ...a, status: "completed" }));
  await ($ as any).turn.complete({ answer: "ok", agentId: "a1" } as any);
  // None ran a request: the terminal drops the block, the app keeps the pill at 0.
  const after = await band($, "terminal");
  expect(after.texts.some((t: string) => t.includes("agent") || t.includes("running"))).toBe(false);
  const app = await band($, "desktop");
  expect(app.texts).toContain("0");
  expect(await cardOf(app.ui, "agents")).toBe("Agents in this thread: 0\nNo subagent in this thread yet.");
});

function countedWorld(on: any, agentList: () => any[]) {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, {});
  const counts = { invalidate: 0, agentList: 0 };
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => (counts.invalidate++, { value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  on("agent.list", () => (counts.agentList++, { value: agentList() }));
  on("turn.complete", () => ({ text: "" }));
  return { clock: clock as any, counts };
}

const isRunningShown = async ($: any) => (await band($, "desktop")).texts.some((t: string) => t.includes("running"));

test("wake: an idle session with no agent and no cache reads the agents once a minute, not every 10 seconds", async ($, on) => {
  const { clock, counts } = countedWorld(on, () => []);
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const before = counts.agentList;
  await advanceMinutes(clock, 5);
  expect(counts.agentList - before).toBe(5);
});

test("wake: the cache countdown redraws the moment its text changes, between minute ticks", async ($, on) => {
  const { clock, counts } = countedWorld(on, () => []);
  withUsage(on, LIMITS);
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  await settled();
  await clock.advance(29_000);
  await settled();
  const before = counts.invalidate;
  await clock.advance(2_000);
  await settled();
  expect(counts.invalidate).toBe(before + 1);
  expect((await band($, "terminal")).texts).toContain("59 min");
});

test("wake: a running agent is watched every 10 seconds, so its end shows without any turn", async ($, on) => {
  let list = [{ id: "a1", description: "Review the diff", type: "Plan", status: "running" }];
  const { clock } = countedWorld(on, () => list);
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect(await isRunningShown($)).toBe(true);
  list = list.map((a) => ({ ...a, status: "completed" }));
  await clock.advance(10_000);
  await settled();
  expect(await isRunningShown($)).toBe(false);
});

test("wake: a new agent shows as running from its first request", async ($, on) => {
  let list: any[] = [];
  countedWorld(on, () => list);
  withUsage(on, LIMITS);
  on("turn.step", async function* () {
    return { turnId: "t", index: 0, answer: "", toolUses: [], stopReason: "end_turn", usage: null };
  });
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect(await isRunningShown($)).toBe(false);
  list = [{ id: "a1", description: "Review the diff", type: "Plan", status: "running" }];
  const stream = ($ as any).turn.step({ turnId: "t", index: 0, model: "claude-haiku-5-5", agentId: "a1", messageCount: 2 });
  for await (const _ of stream) {
  }
  expect(await isRunningShown($)).toBe(true);
});

test("agents: the card splits the cost by model and effort, and what delegating saved", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: 10 } } }));
  on("agent.list", () => ({
    value: [
      { id: "h1", description: "List the files", type: "Explore", status: "completed" },
      { id: "h2", description: "Check the captures", type: "general-purpose", status: "completed" },
      { id: "s1", description: "Sum up the README", type: "general-purpose", status: "completed" },
    ],
  }));
  on("turn.complete", () => ({ text: "" }));
  // 98k tokens a request, under Haiku 5.5's 100k threshold.
  const work = { input_tokens: 2_000, cache_read_input_tokens: 70_000, cache_creation_input_tokens: 6_000, output_tokens: 20_000 };
  engineStep(on, [HIT, { ...work, model: "claude-haiku-5-5" }, { ...work, model: "claude-haiku-5-5" }, { ...work, model: "claude-sonnet-5-5" }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  for (const [agentId, model, effort] of [["h1", "claude-haiku-5-5", "medium"], ["h2", "claude-haiku-5-5", "high"], ["s1", "claude-sonnet-5-5", "high"]]) {
    const stream = ($ as any).turn.step({ turnId: "t", index: 0, model, effort, agentId, messageCount: 2 });
    for await (const _ of stream) {
    }
    await ($ as any).turn.complete({ answer: "ok", agentId } as any);
  }
  // Each request at list prices: fresh input, cache reads, 5-minute cache writes, output at 5× input.
  const cost = (p: { input: number; read: number }) => (2_000 * p.input + 70_000 * p.read + 6_000 * 1.25 * p.input + 20_000 * 5 * p.input) / 1e6;
  const haiku = 2 * cost(PRICE["claude-haiku-5-5"]);
  const sonnet = cost(PRICE["claude-sonnet-5-5"]);
  const saved = 3 * cost(PRICE["claude-opus-5-5"]) - haiku - sonnet;
  const { ui, texts } = await band($, "desktop");
  expect(texts).toContain("3");
  expect(await cardOf(ui, "agents")).toBe(
    [
      "Agents in this thread: 3",
      `Opus 5.5 · main thread: ≈ ${en$(10 - haiku - sonnet)} · 98%`,
      `Sonnet 5.5 · 1 agent: ≈ ${en$(sonnet)} · 2%`,
      "  effort high ×1 · 98k tokens",
      `Haiku 5.5 · 2 agents: ≈ ${en$(haiku)} · < 1%`,
      "  effort medium ×1 · high ×1 · 196k tokens",
      `Delegating: ≈ ${en$(saved)} saved compared with Opus 5.5.`,
    ].join("\n"),
  );
  // The detail lines are dim.
  const detail: any = await ui.find({ type: "Text", text: "  effort high ×1 · 98k tokens" });
  expect(detail?.props?.dimColor).toBe(true);
  // Kept in the store: a resumed thread finds its agents again.
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  expect(String(await cardOf((await band($, "desktop")).ui, "agents"))).toContain("Haiku 5.5 · 2 agents");
});

test("desktop icons: gauge centred at y=12", async ($, on) => {
  world(on);
  on("turn.complete", () => ({ text: "" }));
  const costs = [4.0, 4.84];
  let call = 0;
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 400_000 + call * 1_000, window: 1_000_000, percent: 40 }, rateLimits: LIMITS, cost: { usd: costs[Math.min(call++, costs.length - 1)] } } }));
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  await ($ as any).turn.complete({ answer: "ok" } as any);
  const { ui } = await band($, "desktop");
  const svgs = (await ui.findAll({ type: "Svg" })) as any[];
  const source = (alt: string) => String(svgs.find((s) => s.props?.alt === alt)?.props?.source);
  expect(source("5-hour limit")).toContain('<g transform="translate(0 0.5)"><path d="M3.6 18.5');
});

test("cache expired from 300k: what gets written again, and a new thread", async ($, on) => {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, {});
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  withUsage(on, LIMITS, { tokens: 741_000, window: 1_000_000, percent: 74 });
  engineStep(on, [HIT]);
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  await step($, HIT);
  await (clock as any).advance(61 * 60_000);
  const { texts } = await band($, "terminal");
  // A new thread avoids rewriting the whole context; a compaction would read it all again.
  // The terminal has no tooltip: the advice stays on the line.
  expect(texts).toContain(`· 741k to rewrite ≈ ${en$(rewriteCost(741_000))} · new thread`);
  expect(texts.join(" ")).not.toContain("/compact");
  // In the app the advice moves to the cache pill's hover card.
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain(`741k to rewrite ≈ ${en$(rewriteCost(741_000))}`);
  expect(desktop.texts.join(" ")).not.toContain("new thread");
  const tip = String(await cacheTip(desktop.ui));
  expect(tip).toContain(`The next message writes the whole context (741k) again at full price, ≈ ${en$(rewriteCost(741_000))}.`);
  expect(tip).toContain("A new thread avoids this rewrite; a compaction would read it all again.");
  expect(tip).not.toContain("/compact");
});

test("last prompt: its share of the 5-hour limit next to its cost", async ($, on) => {
  world(on, { LANG: "fr_FR.UTF-8" });
  on("turn.complete", () => ({ text: "" }));
  const steps = [
    { usd: 4.0, five: 30 },
    { usd: 5.07, five: 32.5 },
  ];
  let call = 0;
  on("session.usage", () => {
    const s = steps[Math.min(call++, steps.length - 1)];
    return { value: { startedAt: NOW, context: { tokens: 107_000 + call * 1_000, window: 1_000_000, percent: 11 }, rateLimits: [{ ...LIMITS[1], percentUsed: s.five }, LIMITS[0]], cost: { usd: s.usd } } };
  });
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await ($ as any).turn.complete({ answer: "ok" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("(+1,07 $ · +2,5 % 5h)");
});

test("cache: below 90% served, the share before the time", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  const PART = { ...HIT, cache_read_input_tokens: 72_000, cache_creation_input_tokens: 0, input_tokens: 28_000 };
  engineStep(on, [PART]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, PART);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("72%");
  expect(texts).toContain("· 1h00");
});

test("cost: no cents from 100 dollars", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: 134.69 } } }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("≈ $135");
});

test("desktop: pills never shrink, and the 5-hour reset time sits in the pill's hover card", async ($, on) => {
  world(on);
  withUsage(on, LIMITS);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui } = await band($, "desktop");
  const pills = ((await ui.findAll({ type: "Box" })) as any[]).filter((b) => b.props?.backgroundColor && b.props?.position !== "absolute");
  for (const p of pills) expect(p.props?.flexShrink).toBe(0);
  expect(await cardOf(ui, "gauge-5h")).toBe(`Resets: ${at(NOW + 3 * 3_600_000)} (in 3h00)`);
  const footer: any = await ui.find({ type: "Text", text: `Resets: ${at(NOW + 3 * 3_600_000)} (in 3h00)` });
  expect(footer?.props?.bold).toBe(true);
  expect(await cardOf(ui, "gauge-7d")).toContain(`${CARD_RULE}\nResets: ${momentText(NOW + 3 * 86_400_000)} (in 3d00h)`);
});

// ---------- Compaction ----------

test("cache: after a model switch, the whole context at the new model's price", async ($, on) => {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, {});
  let model = "claude-opus-5-5[1m]";
  on("session.model", () => ({ value: model }));
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  withUsage(on, LIMITS, { tokens: 741_000, window: 1_000_000, percent: 74 });
  engineStep(on, [HIT]);
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  await step($, HIT);
  await (clock as any).advance(5 * 60_000);
  // Same model: the cache is warm, nothing to say.
  expect((await band($, "terminal")).texts.join(" ")).not.toContain("model changed");
  // /model to Fable 5.2 ($8 a million in, a 1-hour write at 2x): 741k written again.
  model = "claude-fable-5-2[1m]";
  const fable = en$((741_000 * 16) / 1e6);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("model changed");
  expect(texts).toContain(`· 741k to rewrite ≈ ${fable} · new thread`);
  const desktop = await band($, "desktop");
  const pill: any = await desktop.ui.find({ type: "Text", text: "model changed" });
  expect(pill?.props?.color).toBe("#a8690a");
  const tip = String(await cacheTip(desktop.ui));
  expect(tip).toContain(`Model changed (Opus 5.5 → Fable 5.2): the cache does not follow. The next message writes the whole context (741k) again at Fable 5.2's price, ≈ ${fable}.`);
  expect(tip).toContain("Back on Opus 5.5 before ");
  // Once the cache lapsed the pill says expired, still at the new model's price.
  await (clock as any).advance(61 * 60_000);
  expect((await band($, "terminal")).texts).toContain(`· 741k to rewrite ≈ ${fable} · new thread`);
  expect((await band($, "terminal")).texts).toContain("expired");
  // Back on the model before, the price is its own again.
  model = "claude-opus-5-5";
  expect((await band($, "terminal")).texts).toContain(`· 741k to rewrite ≈ ${en$(rewriteCost(741_000))} · new thread`);
});

test("cache: after a model switch, French: \"d'Opus\", \"de Fable\"", async ($, on) => {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, { LANG: "fr_FR.UTF-8" });
  let model = "claude-fable-5-2";
  on("session.model", () => ({ value: model }));
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  withUsage(on, LIMITS, { tokens: 254_000, window: 1_000_000, percent: 25 });
  engineStep(on, [{ ...HIT, model: "claude-fable-5-2" }]);
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  await step($, { ...HIT, model: "claude-fable-5-2" }, "claude-fable-5-2");
  await (clock as any).advance(5 * 60_000);
  model = "claude-opus-5-5";
  let tip = String(await cacheTip((await band($, "desktop")).ui));
  expect(tip).toContain("au prix d'Opus 5.5");
  expect(tip).toContain("En revenant à Fable 5.2 avant ");
  model = "claude-sonnet-5-5";
  tip = String(await cacheTip((await band($, "desktop")).ui));
  expect(tip).toContain("au prix de Sonnet 5.5");
});

test("cache: a model the engine does not name changes nothing", async ($, on) => {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, {});
  on("session.model", () => {
    throw new Error("no model");
  });
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  withUsage(on, LIMITS, { tokens: 741_000, window: 1_000_000, percent: 74 });
  engineStep(on, [HIT]);
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  await step($, HIT);
  await (clock as any).advance(5 * 60_000);
  expect((await band($, "terminal")).texts.join(" ")).not.toContain("model changed");
});

// A large thread whose cache expired, as the band showed it before a /compact.
async function largeExpired($: any, on: any, compaction: Record<string, unknown>) {
  const clock = appClock(on);
  mock.store(on, {});
  mock.env(on, {});
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  on("turn.complete", () => ({ text: "" }));
  on("session.compact", () => compaction);
  withUsage(on, LIMITS, { tokens: 784_000, window: 1_000_000, percent: 78 });
  engineStep(on, [
    { ...HIT, cache_read_input_tokens: 780_000 },
    // The first request after the compaction writes the whole, smaller, context.
    { ...MISS, cache_creation_input_tokens: 47_700 },
  ]);
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  await step($, HIT);
  await (clock as any).advance(75 * 60_000);
  return clock;
}

test("compaction: the context drops at once, no expired cache", async ($, on) => {
  await largeExpired($, on, { messages: [{ role: "user", text: "Summary of the thread", toolUses: [] }], tokensBefore: 784_000, tokensAfter: 48_000 });
  const before = await band($, "terminal");
  expect(before.texts).toContain("784k");
  expect(before.texts).toContain("expired");
  expect(before.texts).toContain(`· 784k to rewrite ≈ ${en$(rewriteCost(784_000))} · new thread`);
  await ($ as any).session.compact({ trigger: "manual", messages: [{ role: "user", text: "Go on", toolUses: [] }, { role: "assistant", text: "Done", toolUses: [] }] });
  const after = await band($, "terminal");
  expect(after.texts).toContain("48k");
  expect(after.texts).not.toContain("784k");
  expect(after.texts.join(" ")).not.toContain("new thread");
  expect(after.texts).not.toContain("expired");
  expect(after.texts).toContain("compacted");
  expect(await cacheTip((await band($, "desktop")).ui)).toBe("Compacted: the next message writes a new, smaller cache.");
  // The next request writes a new cache: neither a miss nor expired.
  await step($, HIT);
  const next = await band($, "terminal");
  expect(next.texts).not.toContain("compacted");
  expect(next.texts.join(" ")).not.toContain("missed");
  expect(next.texts).toContain("1h00");
});

test("compaction: a skipped one changes nothing", async ($, on) => {
  await largeExpired($, on, { skip: "blocked by a hook" });
  await ($ as any).session.compact({ trigger: "manual", messages: [{ role: "user", text: "Go on", toolUses: [] }, { role: "assistant", text: "Done", toolUses: [] }] });
  const { texts } = await band($, "terminal");
  expect(texts).toContain("784k");
  expect(texts).toContain("expired");
  expect(texts).not.toContain("compacted");
});

// ---------- Cache prices ----------

// A large thread: 289k of context, 287k of it read from the cache by the last message.
const BIG = { tokens: 289_000, window: 1_000_000, percent: 29 };
const BIG_HIT = { model: "claude-opus-5-5", input_tokens: 300, cache_read_input_tokens: 287_000, cache_creation_input_tokens: 1_700, output_tokens: 500 };

// Model ids as providers spell them, and the list price each one should find.
for (const [model, family] of [
  ["claude-opus-5-5", "claude-opus-5-5"],
  ["claude-opus-5-5[1m]", "claude-opus-5-5"],
  ["us.anthropic.claude-sonnet-5-5", "claude-sonnet-5-5"],
  ["claude-haiku-4-5-20251001", "claude-haiku-4-5"],
  ["claude-unknown-9", null],
] as const) {
  test(`cache price of ${model}`, async ($, on) => {
    world(on);
    withUsage(on, LIMITS, BIG);
    engineStep(on, [{ ...BIG_HIT, model }]);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    await step($, { ...BIG_HIT, model }, model);
    const tip = String(await cacheTip((await band($, "desktop")).ui));
    if (family) {
      expect(tip).toContain(`Reading the context: ≈ ${en$(readCost(289_000, family))} a message. If it expires: ≈ ${en$(rewriteCost(289_000, family))} to write it again.`);
    } else {
      // Unknown: tokens only, no price anywhere.
      expect(tip).toContain("Last message: 99% read from the cache (287k).");
      expect(tip).not.toContain("$");
    }
  });
}

test("cache tooltip, warm, French: lifetime observed, costs, savings", async ($, on) => {
  const clock = world(on, { LANG: "fr_FR.UTF-8" });
  withUsage(on, LIMITS, BIG);
  engineStep(on, [BIG_HIT, BIG_HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, BIG_HIT);
  // A hit 6 minutes later proves the 1-hour lifetime.
  await clock.advance(6 * 60_000);
  await step($, BIG_HIT);
  const { ui, texts } = await band($, "desktop");
  // The pill itself is unchanged: the time left alone.
  expect(texts).toContain("1h00");
  expect(texts.join(" ")).not.toContain("$");
  expect(await cacheTip(ui)).toBe(
    [
      `Cache chaud jusqu'à ${at(NOW + 6 * 60_000 + 3_600_000)} (durée 1 h constatée).`,
      // 287k read out of a 289.3k prompt.
      "Dernier message : 99 % lu depuis le cache (287k).",
      `Relire le contexte : ≈ ${fr$(readCost(289_000))} par message. S'il expire : ≈ ${fr$(rewriteCost(289_000))} pour le réécrire.`,
      // Two hits of 287k each, at the input price minus the cache-read price.
      `Ce fil : ≈ ${fr$(2 * savedBy(287_000))} économisés grâce au cache.`,
    ].join("\n"),
  );
});

test("cache tooltip, warm, English: lifetime assumed", async ($, on) => {
  world(on);
  withUsage(on, LIMITS, BIG);
  engineStep(on, [BIG_HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, BIG_HIT);
  await step($, BIG_HIT);
  expect(await cacheTip((await band($, "desktop")).ui)).toBe(
    [
      `Cache warm until ${at(NOW + 3_600_000)} (1-hour lifetime, assumed).`,
      "Last message: 99% read from the cache (287k).",
      `Reading the context: ≈ ${en$(readCost(289_000))} a message. If it expires: ≈ ${en$(rewriteCost(289_000))} to write it again.`,
      `This thread: ≈ ${en$(2 * savedBy(287_000))} saved by the cache.`,
    ].join("\n"),
  );
});

test("cache: under 10 minutes and under 90% served, the stake after the time", async ($, on) => {
  const clock = world(on);
  withUsage(on, LIMITS);
  const PART = { ...HIT, cache_read_input_tokens: 72_000, cache_creation_input_tokens: 0, input_tokens: 28_000 };
  engineStep(on, [PART]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, PART);
  await clock.advance(55 * 60_000);
  const { ui, texts } = await band($, "terminal");
  expect(texts).toContain("72%");
  const time: any = await ui.find({ type: "Text", text: "· 5 min" });
  expect(time?.props?.color).toBe("#a8690a");
  expect(texts).toContain(`· ${en$(rewriteCost(107_000))} at stake`);
  expect(texts.indexOf("· 5 min")).toBeLessThan(texts.indexOf(`· ${en$(rewriteCost(107_000))} at stake`));
});

test("cache expired at 150k: the price in the pill, /compact in the tooltip", async ($, on) => {
  const clock = world(on);
  withUsage(on, LIMITS, { tokens: 150_000, window: 1_000_000, percent: 15 });
  engineStep(on, [HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  await clock.advance(61 * 60_000);
  const desktop = await band($, "desktop");
  expect(desktop.texts).toContain(`150k to rewrite ≈ ${en$(rewriteCost(150_000))}`);
  expect(desktop.texts.join(" ")).not.toContain("/compact");
  expect(await cacheTip(desktop.ui)).toBe(
    `The next message writes the whole context (150k) again at full price, ≈ ${en$(rewriteCost(150_000))}.\n/compact before going on: the context written again will be smaller.`,
  );
  // The terminal, without a tooltip, keeps the advice on the line.
  const { texts } = await band($, "terminal");
  expect(texts).toContain(`· 150k to rewrite ≈ ${en$(rewriteCost(150_000))} · /compact`);
});

test("cache: an unknown model shows tokens, never dollars", async ($, on) => {
  const clock = world(on);
  withUsage(on, LIMITS);
  const OTHER = { ...HIT, model: "claude-unknown-9" };
  engineStep(on, [OTHER]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, OTHER, "claude-unknown-9");
  await clock.advance(55 * 60_000);
  let desktop = await band($, "desktop");
  expect(desktop.texts).toContain("107k at stake");
  expect(desktop.texts.join(" ")).not.toContain("$");
  expect(await cacheTip(desktop.ui)).toBe(`The cache expires at ${at(NOW + 3_600_000)}. Send your next message before then, or it writes 107k tokens again.`);
  await clock.advance(6 * 60_000);
  desktop = await band($, "desktop");
  expect(desktop.texts).toContain("107k to rewrite");
  expect(desktop.texts.join(" ")).not.toContain("$");
  expect(String(await cacheTip(desktop.ui))).not.toContain("$");
  const { texts } = await band($, "terminal");
  expect(texts).toContain("· 107k to rewrite · /compact");
});

test("cache savings: kept in the store, back on a resumed session", async ($, on) => {
  appClock(on);
  mock.env(on, {});
  const store = new Map<string, unknown>();
  on("store.get", (_$: any, e: any) => ({ value: store.get(e.key) }));
  on("store.set", (_$: any, e: any) => (store.set(e.key, e.value), { value: undefined }));
  on("store.delete", (_$: any, e: any) => (store.delete(e.key), { value: undefined }));
  on("store.keys", () => ({ value: [...store.keys()] }));
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  on("ui.render", ($: any, e: any) => $.ui.resolve(e).Box({ children: [] }));
  on("turn.complete", () => ({ text: "" }));
  withUsage(on, LIMITS, BIG);
  engineStep(on, [BIG_HIT]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, BIG_HIT);
  await step($, BIG_HIT);
  await ($ as any).turn.complete({ answer: "ok" } as any);
  const saved = (store.get("turns:session-1") as any)?.saved;
  expect(Math.abs(saved - 2 * savedBy(287_000))).toBeLessThan(1e-9);
  // Restarted: the figure comes back from the store, not from new requests.
  await $.session.start({ source: "resume", cwd: "/tmp" } as any);
  expect(String(await cacheTip((await band($, "desktop")).ui))).toContain(`This thread: ≈ ${en$(2 * savedBy(287_000))} saved by the cache.`);
});

// ---------- Agents card: each running agent's latest tool call, the last batch ----------

// Each request answers with the tools queued by use().
function crew(on: any, env: Record<string, string> = {}, steps = true) {
  const clock = world(on, env);
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: 10 } } }));
  on("turn.complete", () => ({ text: "" }));
  if (steps) on("turn.step", async function* () {
    const { uses, stop } = next.shift() ?? { uses: [], stop: "end_turn" };
    return { turnId: "t", index: 0, answer: "", toolUses: uses.map((name: string) => ({ name, input: { command: "SECRET=x" } })), stopReason: stop, usage: null };
  });
  return { advance: (ms: number) => clock.advance(ms) };
}

// The tools a subagent's response asks for; "tool_use" leaves the agent waiting on them.
const next: Array<{ uses: string[]; stop: string }> = [];
async function use($: any, agentId: string, tool?: string, stop = "end_turn") {
  next.push({ uses: tool ? [tool] : [], stop });
  const stream = $.turn.step({ turnId: "t", index: 0, model: "claude-haiku-5-5", effort: "medium", agentId, messageCount: 2 });
  for await (const _ of stream) {
  }
}

// The agents $.agent.list() names: the engine lists one from its spawn, then marks it done. A
// subagent's turn end makes the mod read the list again.
function roster(on: any, others: any[] = []) {
  const list: any[] = [];
  on("agent.list", () => ({ value: [...others, ...list] }));
  const add = async ($: any, ids: string[], parentId?: string) => {
    for (const id of ids) list.push({ id, description: id, type: "general-purpose", status: "running", ...(parentId ? { parentId } : {}) });
    await $.turn.complete({ answer: "", agentId: ids[0] } as any);
  };
  return {
    add: ($: any, ...ids: string[]) => add($, ids),
    addUnder: ($: any, parentId: string, id: string) => add($, [id], parentId),
    done: () => list.forEach((a) => (a.status = "completed")),
  };
}

// A subagent's request answered by engineStep's next usage.
async function agentStep($: any, agentId: string, model = "claude-haiku-5-5") {
  const stream = $.turn.step({ turnId: "t", index: 0, model, effort: "medium", agentId, messageCount: 2 });
  for await (const _ of stream) {
  }
}

const agentsCard = async ($: any) => String(await cardOf((await band($, "desktop")).ui, "agents"));

test("prices: Bedrock and Vertex ids find the same model as the API's (#9)", () => {
  for (const id of [
    "claude-sonnet-5-5",
    "claude-sonnet-5-5-20260101",
    "claude-sonnet-5-5[1m]",
    "anthropic.claude-sonnet-5-5-20260101-v1:0",
    "us.anthropic.claude-sonnet-5-5-20260101-v1:0",
    "eu.anthropic.claude-sonnet-5-5-v2",
    "claude-sonnet-5-5@20260101",
    "publishers/anthropic/models/claude-sonnet-5-5@20260101",
  ]) expect(modelId(id)).toBe("claude-sonnet-5-5");
  // The 1M-context alias a setting can pin (ANTHROPIC_DEFAULT_FABLE_MODEL).
  expect(modelId("claude-fable-5-2[1m]")).toBe("claude-fable-5-2");
});

test("agents: a tool's name in Claude Code's words, never its arguments", () => {
  expect(toolText("Bash")).toBe("Bash");
  expect(toolText("mcp__github__list_issues")).toBe("github:list_issues");
  // A connector's UUID says nothing; a long server name gives way to the tool's.
  expect(toolText("mcp__8377b461-f34f-4b2d-a906-1f52a65d3dc1__get-product")).toBe("get-product");
  expect(toolText("mcp__claude-in-chrome__javascript_tool")).toBe("claude-…:javascript_tool");
  for (const tool of ["mcp__claude-in-chrome__javascript_tool", "mcp__plugin_pdf-viewer_pdf__display_pdf", "Bash"]) {
    expect(`  ↳ ${toolText(tool)} · 123 вызова`.length).toBeLessThanOrEqual(55);
  }
});

test("agents: a start more than 30 s after everything before it had ended opens a new batch", () => {
  const a = { id: "a", from: 0, to: 60_000, ran: true };
  expect(batchesOf([a, { id: "b", from: 90_000, to: 95_000, ran: true }]).length).toBe(1);
  expect(batchesOf([a, { id: "b", from: 90_001, to: 95_000, ran: true }]).length).toBe(2);

  const batches = batchesOf([
    { id: "a", from: 0, to: 60_000, ran: true },
    { id: "b", from: 5_000, to: 50_000, ran: true },
    { id: "c", from: 200_000, to: null, ran: true },
    { id: "d", from: 210_000, to: 220_000, ran: true },
    { id: "z", from: 0, to: 0, ran: false },
  ]);
  expect(batches.map((b: any[]) => b.map((r) => r.id))).toEqual([["a", "b"], ["c", "d"]]);
});

test("agents: each running agent's latest tool call, then the batch's receipt", async ($, on) => {
  const clock = crew(on);
  let list = [
    { id: "a", description: "Sum up the README", type: "general-purpose", status: "running" },
    { id: "b", description: "Check the captures", type: "general-purpose", status: "running" },
  ];
  on("agent.list", () => ({ value: list }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await use($, "a", "Bash");
  await use($, "a", "Bash");
  await use($, "b", "Read");
  // The main thread's own calls draw no line.
  await use($, "", "Glob");
  const running = String(await cardOf((await band($, "desktop")).ui, "agents"));
  expect(running).toContain("Running: general-purpose · “Sum up the README” · < 1 min\n  ↳ Bash · 2 calls");
  expect(running).toContain("  ↳ Read · 1 call");
  // Never a tool's arguments, nor the main thread's own calls.
  expect(running).not.toContain("SECRET");
  expect(running).not.toContain("Glob");
  expect(running).not.toContain("Last batch");
  // b's last call a minute in, a's at 1 min 50; then both end and the 10-second ticker reads the
  // list again: each ends at its last trace, not at that reading.
  await clock.advance(60_000);
  await use($, "b", "Read");
  await clock.advance(50_000);
  await use($, "a", "Bash");
  list = list.map((a) => ({ ...a, status: "completed" }));
  await clock.advance(10_000);
  const done = await agentsCard($);
  expect(done).toContain("Last batch: 2 agents in 1 min 50\n  1.5× in parallel · 5 tool calls");
  expect(done).not.toContain("↳");
  // The card's lines stay short: the app wraps past about 55 characters.
  for (const line of done.split("\n").filter((l) => l.includes("batch") || l.includes("parallel"))) expect(line.length).toBeLessThanOrEqual(55);
});

for (const [lang, receipt] of [
  ["en_US.UTF-8", "Last batch: 2 agents in 20 s\n  3 tool calls"],
  ["fr_FR.UTF-8", "Dernier lot : 2 agents en 20 s\n  3 appels d'outils"],
  ["ru_RU.UTF-8", "Последняя группа: 2 агента за 20 с\n  3 вызова инструментов"],
] as const) {
  test(`agents: the last batch's receipt (${lang})`, async ($, on) => {
    const clock = crew(on, { LANG: lang });
    const team = roster(on);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    await team.add($, "w1", "w2");
    await use($, "w1", "Grep");
    await use($, "w2", "Glob");
    await clock.advance(20_000);
    await use($, "w1", "Read");
    expect(String(await cardOf((await band($, "desktop")).ui, "agents"))).not.toContain(receipt.split(" ")[0] + " " + receipt.split(" ")[1]);
    team.done();
    await clock.advance(10_000);
    expect(String(await cardOf((await band($, "desktop")).ui, "agents"))).toContain(receipt);
  });
}

test("agents: one waiting on its own agents stays in the batch until it ends", async ($, on) => {
  const clock = crew(on);
  let list = [
    { id: "a", description: "Lead the review", type: "general-purpose", status: "running" },
    { id: "b", description: "Check the captures", type: "general-purpose", status: "running" },
  ];
  on("agent.list", () => ({ value: list }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await use($, "a", "Read");
  await clock.advance(10_000);
  await use($, "b", "Read");
  list = [{ ...list[0], status: "waiting" }, { ...list[1], status: "completed" }];
  await clock.advance(70_000);
  expect(await agentsCard($)).not.toContain("Last batch");
  await use($, "a", "Write");
  list = list.map((a) => ({ ...a, status: "completed" }));
  await clock.advance(10_000);
  expect(await agentsCard($)).toContain("Last batch: 2 agents in 1 min 20\n  3 tool calls");
});

test("agents: the engine's own forks (no spawn, no list) make no batch", async ($, on) => {
  const clock = crew(on);
  on("agent.list", () => ({ value: [] }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await use($, "fork-memory", "Read");
  await use($, "fork-compact", "Read");
  await clock.advance(20_000);
  await use($, "fork-memory", "Write");
  await clock.advance(120_000);
  expect(await agentsCard($)).not.toContain("Last batch");
});

test("agents: an agent resumed later starts a new run, in a new batch", async ($, on) => {
  const clock = crew(on);
  let list = [
    { id: "a", description: "Read the logs", type: "general-purpose", status: "running" },
    { id: "b", description: "Check the tests", type: "general-purpose", status: "running" },
  ];
  on("agent.list", () => ({ value: list }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await use($, "a", "Read");
  await use($, "b", "Read");
  await clock.advance(20_000);
  await use($, "a", "Read");
  list = list.map((x) => ({ ...x, status: "completed" }));
  await clock.advance(10_000);
  expect(await agentsCard($)).toContain("Last batch: 2 agents in 20 s\n  3 tool calls");
  // Five minutes later, a is resumed under its id beside a new agent c.
  await clock.advance(300_000);
  list = [{ ...list[0], status: "running" }, list[1], { id: "c", description: "Fix the test", type: "general-purpose", status: "running" }];
  await use($, "a", "Edit");
  await clock.advance(10_000);
  await use($, "c", "Edit");
  await clock.advance(20_000);
  await use($, "a", "Bash");
  list = list.map((x) => ({ ...x, status: "completed" }));
  await clock.advance(10_000);
  // Only the new runs: a from its resume, c; not a's first run five minutes earlier.
  expect(await agentsCard($)).toContain("Last batch: 2 agents in 30 s\n  3 tool calls");
});

test("agents: a teammate idle at start and woken later counts from its wake", async ($, on) => {
  const clock = crew(on);
  let list = [{ id: "t1", description: "Reviewer", type: "teammate", status: "idle" }];
  on("agent.list", () => ({ value: list }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await clock.advance(30 * 60_000);
  list = [{ ...list[0], status: "running" }, { id: "n1", description: "New task", type: "general-purpose", status: "running" }];
  await use($, "t1", "Read");
  await clock.advance(10_000);
  await use($, "n1", "Grep");
  await clock.advance(10_000);
  await use($, "t1", "Write");
  list = [{ ...list[0], status: "idle" }, { ...list[1], status: "completed" }];
  await clock.advance(10_000);
  expect(await agentsCard($)).toContain("Last batch: 2 agents in 20 s\n  3 tool calls");
});

test("agents: an agent stuck open with no trace for 10 minutes no longer hides later batches", async ($, on) => {
  const clock = crew(on);
  // A teammate whose pane died: listed as running for good, never heard from.
  const team = roster(on, [{ id: "z", description: "Gone", type: "teammate", status: "running" }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await clock.advance(11 * 60_000);
  await team.add($, "p", "q");
  await use($, "p", "Read");
  await use($, "q", "Read");
  await clock.advance(30_000);
  await use($, "p", "Write");
  team.done();
  await clock.advance(10_000);
  expect(await agentsCard($)).toContain("Last batch: 2 agents in 30 s\n  3 tool calls");
});

test("agents: the receipt's cost, and none when an agent has no price", async ($, on) => {
  const clock = crew(on, {}, false);
  const team = roster(on);
  // 98k tokens a request, under Haiku 5.5's 100k threshold: $0.01165 each.
  const work = { input_tokens: 2_000, cache_read_input_tokens: 70_000, cache_creation_input_tokens: 6_000, output_tokens: 20_000 };
  engineStep(on, [{ ...work, model: "claude-haiku-5-5" }, { ...work, model: "claude-haiku-5-5" }, { ...work, model: "claude-haiku-5-5" }, { ...work, model: "claude-unknown-9" }, { ...work, model: "claude-haiku-5-5" }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await team.add($, "w1", "w2");
  await agentStep($, "w1");
  await agentStep($, "w2");
  await clock.advance(20_000);
  await agentStep($, "w1");
  team.done();
  await clock.advance(10_000);
  expect(await agentsCard($)).toContain(`Last batch: 2 agents in 20 s · ≈ ${en$(3 * 0.01165)}`);
  // A later batch with an agent the price list does not know: no cost rather than a partial one.
  await clock.advance(120_000);
  await team.add($, "w3", "w4");
  await agentStep($, "w3", "claude-unknown-9");
  await agentStep($, "w4");
  await clock.advance(20_000);
  await use($, "w3", "Read");
  team.done();
  await clock.advance(10_000);
  const card = await agentsCard($);
  expect(card).toContain("Last batch: 2 agents in 20 s\n  1 tool call");
  expect(card).not.toContain("Last batch: 2 agents in 20 s · ≈");
});

test("agents: a subagent inside its parent's time does not count as running side by side", async ($, on) => {
  const clock = crew(on);
  const team = roster(on);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await team.add($, "p");
  await use($, "p", "Agent");
  await clock.advance(10_000);
  await team.addUnder($, "p", "c");
  await use($, "c", "Read");
  await clock.advance(30_000);
  await use($, "c", "Read");
  await clock.advance(20_000);
  await use($, "p", "Write");
  team.done();
  await clock.advance(10_000);
  const card = await agentsCard($);
  expect(card).toContain("Last batch: 2 agents in 1 min\n  4 tool calls");
  expect(card).not.toContain("×");
});

// 7-day estimate: the day part the run-out falls in, as the band writes it (hours after midnight
// belong to the day before).
const FR_DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const FR_PARTS = ["nuit", "matin", "après-midi", "soir"];
function frDayPart(ms: number, short = false) {
  const d = new Date(ms);
  const h = d.getHours();
  if (h < 6) return `nuit de ${FR_DAYS[(d.getDay() + 6) % 7]} à ${FR_DAYS[d.getDay()]}`;
  return `${FR_DAYS[d.getDay()]} ${(short ? ["nuit", "matin", "ap.-m.", "soir"] : FR_PARTS)[h < 12 ? 1 : h < 18 ? 2 : 3]}`;
}
const weekOf = (used: number, daysLeft: number) => [
  { kind: "seven_day", percentUsed: used, resetsAt: new Date(NOW + daysLeft * 86_400_000).toISOString() },
];
const runOutText = (texts: string[]) => texts.find((t) => t.startsWith("⚠"));

test("7-day estimate: at the week's pace the limit runs out before the reset", async ($, on) => {
  world(on, { LANG: "fr_FR.UTF-8" });
  // 70% in 4 days: 17.5% a day, the last 30% gone in about 1.7 days, before the reset in 3.
  withUsage(on, weekOf(70, 3));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "terminal");
  const out = NOW + (30 / 70) * 4 * 86_400_000;
  expect(runOutText(texts)).toBe(`⚠ à court ${frDayPart(out)}`);
  const pill: any = await ui.find({ type: "Text", text: `⚠ à court ${frDayPart(out)}` });
  expect(pill?.props?.color).toBe("#a8690a");
  // In the app: the short warning in the countdown's place.
  const desktop = await band($, "desktop");
  expect(runOutText(desktop.texts)).toBe(`⚠ ${frDayPart(out, true)}`);
  expect(desktop.texts).not.toContain("3j00h");
  const card = await cardOf(desktop.ui, "gauge-7j");
  expect(card).toContain(`Rythme de la semaine : 100 % le ${momentText(out, FR_DAYS)}.`);
  expect(card).not.toContain("Rythme des dernières");
  expect(card).toContain(`${CARD_RULE}\nRemise à zéro : ${momentText(NOW + 3 * 86_400_000, FR_DAYS)} (dans 3j00h)`);
});

test("7-day estimate: none when the pace lasts until the reset", async ($, on) => {
  world(on);
  // 50% in 4 days: the last 50% would take 4 more days, the reset comes in 3.
  withUsage(on, weekOf(50, 3));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { texts } = await band($, "terminal");
  expect(runOutText(texts)).toBeUndefined();
});

test("7-day estimate: none in the week's first day or under 15% used", async ($, on) => {
  world(on);
  withUsage(on, [...weekOf(20, 6.5)]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect(runOutText((await band($, "terminal")).texts)).toBeUndefined();
});

test("7-day estimate: none under 15% used", async ($, on) => {
  world(on);
  withUsage(on, weekOf(14, 6));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect(runOutText((await band($, "terminal")).texts)).toBeUndefined();
});

test("7-day estimate: the week's pace decides, the last day's shown beside it", async ($, on) => {
  const resetsAt = new Date(NOW + 3 * 86_400_000).toISOString();
  // 70% in 4 days: out in about 1.7 days. A day ago 30% was used: 40% in a day, out in 18 hours.
  world(on, {}, { week: [{ at: NOW - 86_400_000, used: 30, resetsAt }] });
  withUsage(on, [{ kind: "seven_day", percentUsed: 70, resetsAt }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "terminal");
  const text = runOutText(texts);
  expect(text?.startsWith("⚠ out ")).toBe(true);
  const pill: any = await ui.find({ type: "Text", text });
  expect(pill?.props?.color).toBe("#a8690a");
  const card = await cardOf((await band($, "desktop")).ui, "gauge-7d");
  expect(card).toBe(
    [
      `This week's speed: 100% used by ${momentText(NOW + (30 / 70) * 4 * 86_400_000)}.`,
      `Last 1d00h speed: 100% used by ${momentText(NOW + 0.75 * 86_400_000)}.`,
      CARD_RULE,
      `Resets: ${momentText(NOW + 3 * 86_400_000)} (in 3d00h)`,
    ].join("\n"),
  );
});

test("7-day estimate: a quiet last day lasts until the reset", async ($, on) => {
  const resetsAt = new Date(NOW + 3 * 86_400_000).toISOString();
  world(on, {}, { week: [{ at: NOW - 86_400_000, used: 68, resetsAt }] });
  withUsage(on, [{ kind: "seven_day", percentUsed: 70, resetsAt }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect(await cardOf((await band($, "desktop")).ui, "gauge-7d")).toContain("Last 1d00h speed: enough until the reset.");
});

test("7-day estimate: red within a day", async ($, on) => {
  // 90% in 6 days: the last 10% gone in about 16 hours.
  world(on);
  withUsage(on, weekOf(90, 1));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  const { ui, texts } = await band($, "terminal");
  const pill: any = await ui.find({ type: "Text", text: runOutText(texts) });
  expect(pill?.props?.color).toBe("red");
});

test("7-day estimate: readings are kept, at most one per half hour", async ($, on) => {
  const clock = appClock(on) as any;
  mock.env(on, {});
  const store = new Map<string, unknown>();
  on("store.get", (_$: any, e: any) => ({ value: store.get(e.key) }));
  on("store.set", (_$: any, e: any) => (store.set(e.key, e.value), { value: undefined }));
  on("store.delete", (_$: any, e: any) => (store.delete(e.key), { value: undefined }));
  on("store.keys", () => ({ value: [...store.keys()] }));
  on("session.id", () => ({ value: "session-1" }));
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd ?? "/tmp" }));
  on("ui.invalidate", () => ({ value: undefined }));
  const resetsAt = new Date(NOW + 3 * 86_400_000).toISOString();
  const seven = (used: number) => [{ kind: "seven_day", percentUsed: used, resetsAt }];
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 1, window: 1_000_000, percent: 0 }, rateLimits: seven(60) } }));
  on("session.measure", (_$: any, e: any) => ({ changed: e.changed }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await clock.advance(10 * 60_000);
  await ($ as any).session.measure({ changed: ["rateLimits"], rateLimits: seven(61) } as any);
  await clock.advance(25 * 60_000);
  await ($ as any).session.measure({ changed: ["rateLimits"], rateLimits: seven(62) } as any);
  const week = store.get("week") as any[];
  expect(week.map((s) => s.used)).toEqual([60, 62]);
});

// ---------- Fixes from issues #5 to #7 ----------

test("narrow terminal: no run-out warning either (#5)", async ($, on) => {
  world(on);
  withUsage(on, weekOf(70, 3));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect(runOutText((await band($, "terminal", 60)).texts)).toBeUndefined();
  expect(runOutText((await band($, "terminal")).texts)).toBeDefined();
});

test("last prompt: no 5-hour share across a reset, even when the new reading is higher (#6)", async ($, on) => {
  world(on, { LANG: "fr_FR.UTF-8" });
  on("turn.complete", () => ({ text: "" }));
  const steps = [
    { usd: 4.0, five: 2, reset: NOW + 60_000 },
    { usd: 5.07, five: 3, reset: NOW + 5 * 3_600_000 },
  ];
  let call = 0;
  on("session.usage", () => {
    const s = steps[Math.min(call++, steps.length - 1)];
    return { value: { startedAt: NOW, context: { tokens: 107_000 + call * 1_000, window: 1_000_000, percent: 11 }, rateLimits: [{ ...LIMITS[1], percentUsed: s.five, resetsAt: new Date(s.reset).toISOString() }, LIMITS[0]], cost: { usd: s.usd } } };
  });
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await ($ as any).turn.complete({ answer: "ok" } as any);
  const { texts } = await band($, "terminal");
  expect(texts).toContain("(+1,07 $)");
  expect(texts.some((t: string) => t.includes("% 5h"))).toBe(false);
});

test("agents: an agent with an unpriced request leaves the main thread without a figure", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: 10 } } }));
  on("agent.list", () => ({ value: [{ id: "h1", description: "List the files", type: "Explore", status: "completed" }] }));
  on("turn.complete", () => ({ text: "" }));
  const work = { input_tokens: 2_000, cache_read_input_tokens: 70_000, cache_creation_input_tokens: 6_000, output_tokens: 20_000 };
  engineStep(on, [HIT, { ...work, model: "claude-haiku-5-5" }, { ...work, model: "claude-unknown-9" }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  for (const model of ["claude-haiku-5-5", "claude-unknown-9"]) {
    const stream = ($ as any).turn.step({ turnId: "t", index: 0, model, effort: "medium", agentId: "h1", messageCount: 2 });
    for await (const _ of stream) {
    }
  }
  await ($ as any).turn.complete({ answer: "ok", agentId: "h1" } as any);
  expect(await agentsCard($)).toContain("Opus 5.5 · main thread\nUnknown 9 · 1 agent\n");
});

test("agents: Opus 5.6 and Sonnet 5.6 have a price, so the main thread keeps only its own share", async ($, on) => {
  world(on);
  on("session.usage", () => ({ value: { startedAt: NOW, context: { tokens: 107_000, window: 1_000_000, percent: 11 }, rateLimits: LIMITS, cost: { usd: 10 } } }));
  on("agent.list", () => ({ value: [] }));
  on("turn.complete", () => ({ text: "" }));
  const million = { input_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 };
  engineStep(on, [HIT, { ...million, model: "claude-opus-5-6" }, { ...million, model: "claude-sonnet-5-6" }]);
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await step($, HIT);
  for (const [agentId, model] of [["o1", "claude-opus-5-6"], ["s1", "claude-sonnet-5-6"]]) {
    const stream = ($ as any).turn.step({ turnId: "t", index: 0, model, effort: "medium", agentId, messageCount: 2 });
    for await (const _ of stream) {
    }
    await ($ as any).turn.complete({ answer: "ok", agentId } as any);
  }
  const card = await agentsCard($);
  expect(card).toContain("Opus 5.5 · main thread: ≈ $4.00");
  expect(card).toContain("≈ $2.00");
});

const TURNS_OF_A = { at: NOW - 60_000, readings: [30, 32, 40].map((p) => ({ tokens: p * 10_000, window: 1_000_000, percent: p })), team: {} };

test("a chat resumed in the same process gets its own numbers back, and the minute tick stays", async ($, on) => {
  const host = appHost();
  const clock = world(on, ZAI_ENV, { "turns:session-a": TURNS_OF_A }, undefined, host);
  on("session.end", (_$: any, e: any) => ({ sessionId: e.sessionId }));
  let context ={ tokens: 20_000, window: 1_000_000, percent: 2 };
  on("session.usage", () => ({ value: { startedAt: NOW, context, rateLimits: [] } }));
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  expect((await band($, "terminal")).texts).toContain("20k");
  await ($ as any).session.end({ reason: "resume", sessionId: "session-1" } as any);
  expect((await band($, "terminal")).texts).toContain("20k");
  host.sessionId = "session-a";
  context = { tokens: 400_000, window: 1_000_000, percent: 40 };
  const { texts } = await band($, "terminal");
  expect(texts).toContain("400k");
  expect(texts).toContain("▲ +80k");
  await advanceMinutes(clock, 1);
  expect(runs.length).toBe(2);
});

test("a run nobody watches checks no limits until an app shows it", async ($, on) => {
  const host = { ...appHost(), surfaces: [] as string[] };
  const clock = world(on, ZAI_ENV, {}, undefined, host);
  on("session.attach", (_$: any, e: any) => ({ clientId: e.clientId }));
  withUsage(on, []);
  const runs = codexbarRuns(on, () => ranWith(ZAI_USAGE));
  let agentReads = 0;
  on("agent.list", () => (agentReads++, { value: [{ id: "a1", description: "Review", type: "Plan", status: "running" }] }));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await advanceMinutes(clock, 2);
  expect(runs.length).toBe(0);
  expect(agentReads).toBe(1);
  host.surfaces = ["desktop"];
  await ($ as any).session.attach({ surface: "desktop", clientId: "window" } as any);
  await settled();
  expect(runs.length).toBe(1);
  expect((await band($, "desktop")).texts).toContain("41%");
});

test("codexbar: a command that hangs is ended after 30 seconds and tried again", async ($, on) => {
  const clock = world(on, ZAI_ENV);
  withUsage(on, []);
  let isHanging = true;
  const runs = codexbarRuns(on, () => (isHanging ? "hangs" : ranWith(ZAI_USAGE)));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  isHanging = false;
  await clock.advance(30_000);
  await settled();
  await clock.advance(30_000);
  await settled();
  expect(runs.length).toBe(2);
  expect((await band($, "terminal")).texts).toContain("41%");
});

test("codexbar: CC Switch's database is read again only when it changed", async ($, on) => {
  const clock = world(on, CCSWITCH_ENV);
  withUsage(on, []);
  let databaseTime = 1;
  on("fs.stat", (_$: any, e: any) => ({ value: { size: 10, mtimeMs: e.path.endsWith("-wal") ? 1 : databaseTime, isFile: true, isDirectory: false } }));
  let profile: unknown = COMMANDCODE_PROFILE;
  const runs = ccswitch(on, { currentProviderClaude: "cc-1" }, () => profile, (provider) => usageOf(provider, provider === "deepseek" ? 67 : 41));
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  await settled();
  await advanceMinutes(clock, 3);
  expect(runs.queries().length).toBe(1);
  profile = DEEPSEEK_PROFILE;
  databaseTime = 2;
  await advanceMinutes(clock, 1);
  expect(runs.queries().length).toBe(2);
  expect((await band($, "terminal")).texts).toContain("67%");
});

test("codexbar: a slow CC Switch database doesn't hold the session's start", async ($, on) => {
  const clock = world(on, CCSWITCH_ENV);
  withUsage(on, []);
  on("fs.read", () => ({ value: "{}" }));
  answerCommands(on, () => "hangs");
  await $.session.start({ source: "startup", cwd: "/tmp" } as any);
  expect((await band($, "terminal")).texts).toContain("107k");
  await clock.advance(5_000);
});

for (const status of ["idle", "waiting"]) {
  test(`wake: an agent that is ${status} is read once a minute, not every 10 seconds`, async ($, on) => {
    const { clock, counts } = countedWorld(on, () => [{ id: "t1", description: "Reviewer", type: "teammate", status }]);
    withUsage(on, LIMITS);
    await $.session.start({ source: "startup", cwd: "/tmp" } as any);
    await advanceMinutes(clock, 1);
    const before = counts.agentList;
    await advanceMinutes(clock, 5);
    expect(counts.agentList - before).toBe(5);
  });
}
