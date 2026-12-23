// The page's savings section: a headline, the year, each step of the calculation, and the choices behind it.

import { h } from "./dom.ts";
import {
  boardingsPerBusHour,
  type Choices,
  OURS,
  type Range,
  REPORTS,
  riderHours,
  type Savings,
  savings,
  standardShare,
  type Stops,
  YEARS,
} from "./savings.ts";
import { BUSES, type Scenario } from "./sim.ts";

/** `r` with each end written by `f`, the smaller first, or once if both read the same. */
function span(r: Range, f: (x: number) => string, unit: string): string {
  const [a, b] = [f(r.low), f(r.high)];
  if (a === b) return `${a}${unit}`;
  // A dash between negative numbers would read as another minus sign.
  return `${a}${r.low < 0 ? " to " : "–"}${b}${unit}`;
}

/** `x` with a real minus sign, and no sign on a zero. */
const fixed =
  (digits: number) =>
  (x: number): string => {
    const text = Math.abs(x).toFixed(digits);
    return x < 0 && Number(text) !== 0 ? `−${text}` : text;
  };

const millions = (x: number): string => fixed(1)(x / 1e6);
/** Dollars in whole millions, to the nearest 5, as the range is far wider than that: "$135–175 million". */
function dollars(r: Range): string {
  const nearest = (x: number): number => Math.round(x / 5e6) * 5;
  const low = nearest(r.low);
  const high = nearest(r.high);
  if (low >= 0) return `$${span({ low, high }, fixed(0), " million")}`;
  const signed = (x: number): string => `${x < 0 ? "−" : ""}$${Math.abs(x)}`;
  return span({ low, high }, signed, " million");
}

const flipped = (r: Range): Range => ({ low: -r.high, high: -r.low });

/** The sentence for replacing bus 1 with bus `n`. */
function headline(to: Scenario, n: number, s: Savings): HTMLElement {
  const start = `Replacing New York's standard buses, if all were like bus 1, with bus ${n}, the ${BUSES[to.bus].name},`;
  const amounts = (r: Savings): (Node | string)[] => [
    h("strong", {}, `${span(r.hours, millions, " million hours")} a year`),
    ", worth ",
    h("strong", {}, dollars(r.dollars)),
    ".",
  ];
  const { low, high } = s.perRider;
  if (Math.max(Math.abs(low), Math.abs(high)) < 0.005)
    return h("p", { className: "headline" }, start, " would save no time.");
  if (low >= 0)
    return h(
      "p",
      { className: "headline" },
      start,
      " would save riders ",
      ...amounts(s),
    );
  if (high <= 0)
    return h(
      "p",
      { className: "headline" },
      start,
      " would cost riders ",
      ...amounts({
        ...s,
        hours: flipped(s.hours),
        dollars: flipped(s.dollars),
      }),
    );
  return h(
    "p",
    { className: "headline" },
    start,
    " could cost riders time or save it: ",
    ...amounts(s),
  );
}

/** Bus `n` on the page, and what replacing bus 1 with it saves. */
interface Compared {
  to: Scenario;
  n: number;
  saved: Savings;
}

function table(compared: Compared[], choices: Choices): HTMLElement {
  const all = compared.map((c) => c.saved);
  const row = (
    label: string,
    note: string,
    value: (s: Savings) => string,
  ): HTMLElement =>
    h(
      "tr",
      {},
      h("th", { scope: "row" }, label, h("small", {}, note)),
      ...all.map((s) => h("td", {}, value(s))),
    );
  const hours = riderHours(choices.year);
  return h(
    "div",
    { className: "steps" },
    h(
      "table",
      {},
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col" }, "Step"),
          ...compared.map(({ n }) => h("th", { scope: "col" }, `Bus 1 → ${n}`)),
        ),
      ),
      h(
        "tbody",
        {},
        row("Bus 1's time per rider", "at stops, to get on and off", (s) =>
          span(s.before, fixed(2), " s"),
        ),
        row("New bus's time per rider", "the same trip", (s) =>
          span(s.after, fixed(2), " s"),
        ),
        row("Saved per rider", "the difference", (s) =>
          span(s.perRider, fixed(2), " s"),
        ),
        row(
          "Saved per bus hour",
          `× ${boardingsPerBusHour(choices.year).toFixed(1)} boardings an hour`,
          (s) => span(s.perBusHour, fixed(0), " s"),
        ),
        row("Share of travel time", "÷ 3,600 seconds", (s) =>
          span(s.shareOfTime, (x) => fixed(1)(x * 100), "%"),
        ),
        row(
          "Riders' hours saved a year",
          `× ${millions(hours)} million hours × ${fixed(0)(standardShare(choices) * 100)}% from standard buses`,
          (s) => span(s.hours, millions, " million"),
        ),
        row("Worth a year", `× $${choices.hourValue} an hour`, (s) =>
          dollars(s.dollars),
        ),
      ),
    ),
  );
}

/** A dropdown of `options`, each a value and its label, showing `value`. */
function select(options: [string, string][]): HTMLSelectElement {
  return h(
    "select",
    {},
    ...options.map(([value, label]) => h("option", { value }, label)),
  );
}

/**
 * Fills `host` for the buses given to `update`, starting from `initial`;
 * `onChange` runs after the reader changes a choice.
 */
export function savingsSection(
  host: HTMLElement,
  initial: Choices,
  onChange: () => void,
): { update: (scenarios: Scenario[]) => void; choices: () => Choices } {
  let choices = initial;
  let shown: Scenario[] = [];

  const year = select(YEARS.map((y) => [String(y), String(y)]));
  const STOPS: [Stops, string][] = [
    ["range", "From Split on/off to Same on/off"],
    ["own", "As each bus is set above"],
    ["report", "Report's: same stops to separate stops"],
  ];
  const stops = select(STOPS);
  const slowdown = select([
    ["", "Only when riders pass each other"],
    ["all", "Report's: at every shared stop"],
  ]);
  const fares = select([
    ["", "As each bus is set above"],
    ["both", "Report's: from all prepaid to all tap"],
  ]);
  const split = select([
    ["", "60%, by miles and riders carried"],
    ["fleet", "Report's: 74%, by number of buses"],
  ]);
  const value = h("input", {
    type: "number",
    min: "0",
    max: "9999",
    step: "1",
    inputMode: "numeric",
  });
  const field = (label: string, control: HTMLElement): HTMLElement =>
    h("label", { className: "field" }, h("span", {}, label), control);
  const preset = (label: string, to: Choices): HTMLButtonElement => {
    const button = h(
      "button",
      { type: "button", className: "secondary" },
      label,
    );
    button.addEventListener("click", () => {
      choices = to;
      draw();
      onChange();
    });
    return button;
  };
  const answer = h("div", { className: "result" });
  const controls = h(
    "details",
    {},
    h("summary", {}, "Change the assumptions"),
    h(
      "div",
      { className: "choices" },
      field("How riders use the doors", stops),
      field("Fares", fares),
      field("20% slowdown", slowdown),
      field("Standard buses' share", split),
      field("Value of an hour, $", value),
    ),
    h(
      "div",
      { className: "presets" },
      preset("Use the published report's", REPORTS),
      preset("Use ours", OURS),
    ),
  );
  const form = h(
    "div",
    { className: "result" },
    h("label", { className: "year" }, "Ridership from", year),
    answer,
    controls,
  );
  host.querySelector(".result")?.replaceWith(form);

  function draw(): void {
    year.value = String(choices.year);
    stops.value = choices.stops;
    slowdown.value = choices.slowdown ? "all" : "";
    // The other ways of using the doors already count who passes whom.
    slowdown.disabled = choices.stops !== "report";
    fares.value = choices.bothFares ? "both" : "";
    split.value = choices.byFleet ? "fleet" : "";
    value.value = String(choices.hourValue);
    const [from, ...rest] = shown;
    if (from === undefined || rest.length === 0) {
      answer.replaceChildren(
        h(
          "p",
          { className: "headline" },
          "Add a second bus above to see what replacing the first with it would save.",
        ),
      );
      return;
    }
    // The yearly numbers are for standard buses only, so articulated ones are left out.
    const standard = (s: Scenario): boolean => BUSES[s.bus].joint === undefined;
    const compared = rest
      .map((to, i) => ({ to, n: i + 2, saved: savings(from, to, choices) }))
      .filter(({ to }) => standard(to));
    if (!standard(from) || compared.length === 0) {
      answer.replaceChildren(
        h(
          "p",
          { className: "headline" },
          "This doesn't cover articulated buses yet. Compare two 40-foot (12 m) buses to see what replacing the first with the second would save.",
        ),
      );
      return;
    }
    answer.replaceChildren(
      ...compared.map(({ to, n, saved }) => headline(to, n, saved)),
      table(compared, choices),
    );
  }

  form.addEventListener("change", () => {
    const n = Number(value.value);
    choices = {
      year: YEARS.find((y) => String(y) === year.value) ?? choices.year,
      stops: STOPS.find(([s]) => s === stops.value)?.[0] ?? choices.stops,
      slowdown: slowdown.value === "all",
      bothFares: fares.value === "both",
      byFleet: split.value === "fleet",
      hourValue:
        value.value !== "" && Number.isInteger(n) && n >= 0 && n <= 9999
          ? n
          : choices.hourValue,
    };
    draw();
    onChange();
  });

  return {
    update: (scenarios) => {
      shown = scenarios;
      draw();
    },
    choices: () => choices,
  };
}
