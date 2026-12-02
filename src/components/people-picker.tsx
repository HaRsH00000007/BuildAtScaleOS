"use client";

import { useState } from "react";

type Person = { id: string; name: string };

/** Several people picked as chips: each pick is a hidden `name` input, so the form posts them as a list. People listed
 * in `exclude` (e.g. the lead, who is already on the project) are left out of the choices. */
export function PeoplePicker({
  name,
  people,
  defaultIds = [],
  exclude = [],
  label,
  placeholder = "Add a person…",
}: {
  name: string;
  people: Person[];
  defaultIds?: string[];
  exclude?: string[];
  label: string;
  placeholder?: string;
}) {
  const [picked, setPicked] = useState<string[]>(defaultIds);
  const shown = picked.filter((id) => !exclude.includes(id));
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "";
  const left = people.filter((p) => !picked.includes(p.id) && !exclude.includes(p.id));
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-1.5 rounded-[10px] border border-line bg-field px-2.5 py-2">
      {shown.map((id) => (
        <span key={id} className="inline-flex items-center gap-1 rounded-full bg-ink py-1 pr-1.5 pl-3 text-[13px] text-on-dark">
          <input type="hidden" name={name} value={id} />
          {nameOf(id)}
          <button type="button" onClick={() => setPicked(picked.filter((x) => x !== id))} aria-label={`Remove ${nameOf(id)}`} className="rounded-full px-1 text-on-dark-muted hover:text-on-dark">
            ×
          </button>
        </span>
      ))}
      {left.length > 0 && (
        <select
          aria-label={label}
          value=""
          onChange={(e) => e.target.value && setPicked([...picked, e.target.value])}
          className="h-8 rounded-full border border-dashed border-subtle bg-transparent px-2 text-[13px] text-ink"
        >
          <option value="">{placeholder}</option>
          {left.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
      {shown.length === 0 && left.length === 0 && <span className="px-1 text-[13px] text-muted">Nobody else to add.</span>}
    </div>
  );
}
