"use client";

import { createContext, useContext } from "react";
import type { Dictionary } from "@/i18n/dictionaries";

/** The words of the shared components, in the reader's language. */
export type UiWords = Dictionary["ui"];

/**
 * Given once by the app's frame, so a shared component (a dialog's close
 * button, a list's pagination) has its words without each screen passing
 * them. Null outside the app: a component then leaves out what needs words.
 */
export const UiWordsContext = createContext<UiWords | null>(null);

export const useUiWords = () => useContext(UiWordsContext);
