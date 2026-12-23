// The page's savings section: a headline, the year, each step of the calculation, and the choices behind it.

import { h, infoField } from "./dom.ts";
import {
  boardingsPerBusHour,
  type Choices,
  isArticulated,
  isMixed,
  OURS,
  type Range,
  REPORTS,
  riderHours,
  type Savings,
  savings,
  sizeShare,
  together,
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

/** Two buses of one size on the page, by their numbers, and what replacing all of New York's of that size saves. */
interface Compared {
  from: Scenario;
  fromN: number;
  to: Scenario;
  n: number;
  saved: Savings;
}

/** Each size's first bus on the page with each other of its size, which could replace it. */
function comparisons(shown: Scenario[], choices: Choices): Compared[] {
  const buses = shown.map((s, i) => ({ s, n: i + 1 }));
  return [false, true].flatMap((articulated) => {
    const [first, ...rest] = buses.filter(
      ({ s }) => isArticulated(s.bus) === articulated,
    );
    if (first === undefined) return [];
    return rest.map(({ s, n }) => ({
      from: first.s,
      fromN: first.n,
      to: s,
      n,
      saved: savings(first.s, s, choices),
    }));
  });
}

const stat = (value: string, label: string): HTMLElement =>
  h("div", { className: "stat" }, h("strong", {}, value), h("span", {}, label));

/** A line of the answer: which buses, and the hours and dollars a year, in words where nothing is saved. */
function answerRow(
  title: string,
  note: string,
  { hours, dollars: worth }: Pick<Savings, "hours" | "dollars">,
  className = "",
): HTMLElement {
  const lost = hours.high <= 0;
  const stats =
    Math.max(Math.abs(hours.low), Math.abs(hours.high)) < 5000
      ? [stat("No change", "both buses stop for the same time")]
      : [
          stat(
            span(lost ? flipped(hours) : hours, millions, " million"),
            `rider hours ${lost ? "lost" : "saved"} a year`,
          ),
          stat(
            dollars(lost ? flipped(worth) : worth),
            `in riders' time ${lost ? "lost" : "saved"} a year`,
          ),
        ];
  return h(
    "div",
    { className: `answer ${className}` },
    h("div", { className: "headline" }, h("h3", {}, title), h("p", {}, note)),
    ...stats,
  );
}

function comparedRow(
  { from, fromN, to, n, saved }: Compared,
  choices: Choices,
): HTMLElement {
  const size = isArticulated(from.bus) ? "articulated" : "standard";
  const now = isMixed(from.bus, choices)
    ? `counting today's buses as a mix of the ${BUSES[from.bus].short} and the Nova LFS Artic`
    : `counting all of today's buses as the ${BUSES[from.bus].short}`;
  return answerRow(
    `Every ${size} bus becomes ${/^[aeiou]/i.test(BUSES[to.bus].short) ? "an" : "a"} ${BUSES[to.bus].short}`,
    `Bus ${fromN} → ${n}, ${now}`,
    saved,
  );
}

function table(compared: Compared[], choices: Choices): HTMLElement {
  const row = (
    label: string,
    note: string,
    value: (s: Savings, c: Compared) => string,
  ): HTMLElement =>
    h(
      "tr",
      {},
      h("th", { scope: "row" }, label, h("small", {}, note)),
      ...compared.map((c) => h("td", {}, value(c.saved, c))),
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
          ...compared.map(({ fromN, n }) =>
            h("th", { scope: "col" }, `Bus ${fromN} → ${n}`),
          ),
        ),
      ),
      h(
        "tbody",
        {},
        row(
          "Today's time per rider",
          "waiting while they get on and off",
          (s) => span(s.before, fixed(2), " s"),
        ),
        row("New bus's time per rider", "for the same trip", (s) =>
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
          "This size's share",
          "of what replacing every bus would save",
          (_, { from }) => `${fixed(0)(sizeShare(from.bus, choices) * 100)}%`,
        ),
        row(
          "Rider hours saved a year",
          `× ${millions(hours)} million hours on all buses × that share`,
          (s) => span(s.hours, millions, " million"),
        ),
        row(
          "What that time is worth a year",
          `× $${choices.hourValue} an hour`,
          (s) => dollars(s.dollars),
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
 * `onChange` runs after the reader changes a choice, and `showBoth` puts both sizes of bus on the page.
 */
export function savingsSection(
  host: HTMLElement,
  initial: Choices,
  onChange: () => void,
  showBoth: () => void,
): { update: (scenarios: Scenario[]) => void; choices: () => Choices } {
  let choices = initial;
  let shown: Scenario[] = [];

  const year = select(YEARS.map((y) => [String(y), String(y)]));
  const STOPS: [Stops, string][] = [
    ["range", "From Different on/off to Same on/off"],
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
  const novas = select([
    ["", "Two channels at a Nova's front door"],
    ["narrow", "Report's: one channel at every door"],
  ]);
  const value = h("input", {
    type: "number",
    min: "0",
    max: "9999",
    step: "1",
    inputMode: "numeric",
  });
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
  const answer = h("div", { className: "answers" });
  const steps = h("div");
  const working = h(
    "details",
    {},
    h("summary", {}, "How this is worked out"),
    steps,
  );
  const controls = h(
    "details",
    {},
    h("summary", {}, "Change the assumptions"),
    h(
      "div",
      { className: "choices" },
      infoField(
        "How riders use the doors",
        stops,
        h(
          "p",
          {},
          "Riders use the doors differently at different stops, so we give a range: from each bus's time with Different on/off to its time with Same on/off.",
        ),
        h(
          "p",
          {},
          "The report's range goes from stops where some riders get on while others get off, each through their own channels, to separate stops, where riders get on at some and off at others.",
        ),
      ),
      infoField(
        "Fares",
        fares,
        h(
          "p",
          {},
          "We use the fares each bus is set to. The report gives a range, from everyone paying before they board to everyone tapping on the bus.",
        ),
      ),
      infoField(
        "20% slowdown",
        slowdown,
        h(
          "p",
          {},
          "Riders take 20% longer when people go both ways through a door. We add that only when riders pass each other. The report adds it at every stop where riders get both on and off.",
        ),
        h(
          "p",
          {},
          "You can change this only with the report's choice for how riders use the doors.",
        ),
      ),
      infoField(
        "Standard buses' share",
        split,
        h(
          "p",
          {},
          "How much of the savings from replacing every bus would come from the standard ones. Articulated buses give the rest. We count the miles each size runs and how many riders it holds. The report counts buses.",
        ),
      ),
      infoField(
        "Today's articulated buses",
        novas,
        h(
          "p",
          {},
          "Many of New York's articulated buses are Novas. We count their front door as wide enough for two riders at once. The report counts one rider at a time at every door.",
        ),
      ),
      infoField(
        "Value of an hour, $",
        value,
        h(
          "p",
          {},
          "What an hour of a rider's time is worth. We start from the MTA's $15 in 2000 and raise it in line with US GDP per person, to $39 in 2026.",
        ),
      ),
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
    working,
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
    novas.value = choices.narrowDoors ? "narrow" : "";
    value.value = String(choices.hourValue);
    const compared = comparisons(shown, choices);
    working.hidden = compared.length === 0;
    if (compared.length === 0) {
      answer.replaceChildren(
        h(
          "p",
          {},
          "We only replace a bus with one of the same length. Add a second bus as long as one above to see what that would save.",
        ),
      );
      return;
    }
    const rows = compared.map((c) => comparedRow(c, choices));
    const [a, b] = compared;
    const sizes = new Set(compared.map((c) => isArticulated(c.from.bus)));
    // With one replacement for each size, they add up to New York's whole fleet.
    if (compared.length === 2 && sizes.size === 2 && a && b)
      rows.push(
        answerRow(
          "Both together",
          "Every local and Select bus in New York",
          together(a.saved, b.saved, choices),
          "both",
        ),
      );
    answer.replaceChildren(...rows);
    if (sizes.size === 1) {
      const more = h(
        "button",
        { type: "button", className: "secondary" },
        "Show standard and articulated buses",
      );
      more.addEventListener("click", showBoth);
      const other = sizes.has(true) ? "standard" : "articulated";
      answer.append(
        h(
          "div",
          { className: "more-buses" },
          h("p", {}, `This doesn't count New York's ${other} buses.`),
          more,
        ),
      );
    }
    steps.replaceChildren(table(compared, choices));
  }

  form.addEventListener("change", () => {
    const n = Number(value.value);
    choices = {
      year: YEARS.find((y) => String(y) === year.value) ?? choices.year,
      stops: STOPS.find(([s]) => s === stops.value)?.[0] ?? choices.stops,
      slowdown: slowdown.value === "all",
      bothFares: fares.value === "both",
      byFleet: split.value === "fleet",
      narrowDoors: novas.value === "narrow",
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
