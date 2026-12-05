/**
 * What a redaction may be (security review 43, S1): the job refuses
 * anything else, and the chain check holds every signed row to the same
 * rules, so that a row the redaction key signed outside them counts as
 * forged.
 */

/** A key of the path: a JSON key or an array index; no leading '-' (review 41, C2). */
export const PATH_KEY = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/;

/**
 * The one marker a masked field holds: `[card data removed]`, or with the
 * incident's reference, `[card data removed, INC-2026-00042]`. Nothing else
 * can be written in place of the value.
 */
export const MARKER = /^\[card data removed(?:, [A-Z]{2,10}-[0-9]{4}-[0-9]{1,5})?\]$/;

export const pathHolds = (path: readonly string[]) => path.length >= 1 && path.length <= 10 && path.every((k) => PATH_KEY.test(k));
export const markerHolds = (marker: string) => MARKER.test(marker);
