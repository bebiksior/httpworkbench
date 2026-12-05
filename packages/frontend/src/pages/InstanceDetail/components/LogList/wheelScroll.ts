const LINE_HEIGHT_PX = 16;

export type WheelDelta = Pick<
  WheelEvent,
  "ctrlKey" | "deltaMode" | "deltaX" | "deltaY"
>;

export const verticalWheelScroll = (
  event: WheelDelta,
  pageHeight: number,
): number | undefined => {
  if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
    return undefined;
  }
  switch (event.deltaMode) {
    case 1:
      return event.deltaY * LINE_HEIGHT_PX;
    case 2:
      return event.deltaY * pageHeight;
    default:
      return event.deltaY;
  }
};
