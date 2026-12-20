/**
 * How wide a page's content runs. Up to the 2xl breakpoint it is as it
 * always was (72rem, 80rem in the night look). On big monitors it widens in
 * steps instead of staying a narrow column in the middle of the screen:
 * 88rem from 1536 pixels, 104rem from 1920 and 112rem from 2240. Forms keep
 * their own narrower width inside it. Written out whole so Tailwind sees
 * every class.
 */
export const pageWidth = {
  calm: "max-w-6xl 2xl:max-w-[88rem] min-[1920px]:max-w-[104rem] min-[2240px]:max-w-[112rem]",
  night: "max-w-7xl 2xl:max-w-[88rem] min-[1920px]:max-w-[104rem] min-[2240px]:max-w-[112rem]",
} as const;
