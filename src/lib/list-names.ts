// Dropdowns that end with "+ Add new…" (review feedback): roles and departments on Add person, asset formats on the task
// form. Pure, so client forms can use it too. The server matches a typed name to an existing entry whatever its case,
// so adding "marketing" when "Marketing" exists picks the existing one instead of creating a duplicate.

/** The option value that means "add a new entry" (its name is typed in the box that appears). */
export const NEW_OPTION = "__new";

export const LIST_NAME_MIN = 2;
export const LIST_NAME_MAX = 60;

/** Trimmed, single-spaced, or null when it is too short or too long. */
export function cleanName(raw: string | null | undefined, max = LIST_NAME_MAX): string | null {
  const name = (raw ?? "").trim().replace(/\s+/g, " ");
  return name.length >= LIST_NAME_MIN && name.length <= max ? name : null;
}

/** The existing entry with this name, ignoring case and extra spaces. */
export function matchName<T extends { name: string }>(items: T[], name: string): T | undefined {
  const key = name.trim().replace(/\s+/g, " ").toLowerCase();
  return items.find((i) => i.name.trim().replace(/\s+/g, " ").toLowerCase() === key);
}
