// Build per-form highlight sets and check them against the IDS owners.
import { numberOfKey } from "./radicals.mjs";

const pua = (id) => id.codePointAt(0) >= 0xe000 && id.codePointAt(0) <= 0xf8ff;
const compareIds = (a, b) =>
  Number(pua(a)) - Number(pua(b)) || a.codePointAt(0) - b.codePointAt(0);
export const compareRadicals = (a, b) =>
  numberOfKey(a) - numberOfKey(b) || a.length - b.length;

function bucket() {
  return {
    size: 0,
    self: [],
    canonical: new Set(),
    operands: new Set(),
    variants: new Set(),
    members: [],
  };
}

function add(g, char, hit, parts) {
  g.size++;
  const self = hit.pos === "self";
  const matched = new Set(hit.ids ?? [hit.id]);
  const numbers = parts.flatMap((id, i) =>
    self || matched.has(id) ? [i] : [],
  );
  if (!numbers.length) throw Error("Missing IDS owner for " + char);
  g.members.push({ char, numbers, self });
  if (self) g.self.push(char);
  const ids = self ? g.operands : hit.variant ? g.variants : g.canonical;
  for (const i of numbers) ids.add(parts[i]);
}

function identifiers(g) {
  return [
    ...new Set([
      ...g.self,
      ...[...g.canonical].sort(compareIds),
      ...[...g.operands].sort(compareIds),
      ...[...g.variants].sort(compareIds),
    ]),
  ];
}

// A site highlights a part solely by its id. Do not publish an id if the same
// id also occurs outside the target in a different member of this form.
function highlights(g, parts, form, dropped) {
  const unsafe = new Set();
  for (const { char, numbers } of g.members) {
    const own = new Set(numbers);
    parts[char].forEach((p, i) => {
      if (!own.has(i)) unsafe.add(p);
    });
  }
  const whole = [...g.operands].every((id) => !unsafe.has(id));
  const ids = identifiers(g).filter(
    (id) =>
      !unsafe.has(id) &&
      (whole ||
        !g.operands.has(id) ||
        g.canonical.has(id) ||
        g.variants.has(id)),
  );
  const members = [];
  for (const m of g.members) {
    const found = parts[m.char].flatMap((id, i) =>
      ids.includes(id) ? [i] : [],
    );
    if (!found.length) {
      dropped.push({ form, char: m.char });
      continue;
    }
    if (
      found.length !== m.numbers.length ||
      found.some((n, i) => n !== m.numbers[i])
    ) {
      throw Error("Partial or ambiguous highlight for " + m.char);
    }
    members.push({
      ...m,
      canonical: m.self || found.every((i) => parts[m.char][i] === ids[0]),
    });
  }
  return { ids, members };
}

export function groupForms(key, { single, label, results }, parts) {
  const buckets = new Map(),
    formOf = new Map(),
    dropped = [];
  for (const [ch, hit] of results) {
    formOf.set(ch, single ? key : null);
    if (hit.id === null) continue;
    const name = single ? label : hit.label;
    if (!buckets.has(name)) buckets.set(name, bucket());
    add(buckets.get(name), ch, hit, parts[ch]);
  }
  if (single && !buckets.size) buckets.set(label, bucket());
  const groups = [...buckets.values()];
  groups.sort(
    (a, b) =>
      b.size - a.size || compareIds(identifiers(a)[0], identifiers(b)[0]),
  );
  const entries = groups.map((group, i) => {
    const form = single ? key : numberOfKey(key) + "-" + (i + 1);
    for (const m of group.members) formOf.set(m.char, form);
    return { radical: key, form, ...highlights(group, parts, form, dropped) };
  });
  return { entries, formOf, dropped };
}
