export const FIT_MAX_HEIGHT_PX = 600;

export const frameSandbox = (options: {
  fitContent: boolean;
  allowRemote: boolean;
}) =>
  options.fitContent && !options.allowRemote
    ? "allow-popups allow-popups-to-escape-sandbox allow-same-origin"
    : "allow-popups allow-popups-to-escape-sandbox";

type MeasurableFrame = {
  style: { height: string };
  contentDocument: { documentElement: { scrollHeight: number } } | null;
};

export const measureContentHeight = (frame: MeasurableFrame) => {
  const root = frame.contentDocument?.documentElement;
  if (root === undefined) {
    return undefined;
  }
  const height = frame.style.height;
  frame.style.height = "0px";
  const contentHeight = root.scrollHeight;
  frame.style.height = height;
  return Math.min(contentHeight, FIT_MAX_HEIGHT_PX);
};
