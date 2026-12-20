/**
 * How wide a page's content runs. Up to the 2xl breakpoint (1536 pixels) it
 * is as it always was: 72rem, 80rem in the night look, which a laptop's
 * content area fills anyway. From there it takes the whole width beside the
 * side menu, up to 192rem, instead of sitting in a column with wide empty
 * bands. Forms keep their own narrower width inside it. Written out whole so
 * Tailwind sees every class.
 */
export const pageWidth = {
  calm: "max-w-6xl 2xl:max-w-[192rem]",
  night: "max-w-7xl 2xl:max-w-[192rem]",
} as const;
